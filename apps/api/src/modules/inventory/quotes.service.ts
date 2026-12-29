import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { QuoteResponse } from "@hotel-booking/contracts";
import { readCancellationPolicy } from "@hotel-booking/pricing";
import {
  isDefinitiveSupplierError,
  operationErrorCategory,
  type SupplierCheckRateResult,
  type SupplierOffer,
} from "@hotel-booking/supplier-kit";
import { CLOCK, type Clock } from "../../common/clock";
import { OffersRepository } from "../../database/repositories/offers.repository";
import {
  SuppliersRepository,
  type SupplierDetail,
} from "../../database/repositories/supplier.repository";
import type {
  OfferDraft,
  OfferSnapshot,
  PendingQuoteData,
  RateOption,
} from "../../domain/inventory/offer";
import { PricingService } from "../pricing/pricing.service";
import { SupplierAdapterRegistry } from "../suppliers/supplier-adapter.registry";
import { toOfferResponse } from "./offer-response";
import { supplierNetFromPrice, toOfferSnapshot } from "./offers.service";
import { InventoryProviderRegistry } from "./inventory-provider.registry";

const MINUTE_MS = 60_000;

type QuoteTerms = {
  readonly currencyCode: string;
  readonly totalAmountMinor: number;
  readonly priceSnapshot: Record<string, unknown>;
  readonly cancellationPolicySnapshot: Record<string, unknown>;
  readonly rateOptions: readonly RateOption[];
  readonly selectedRateOptionId: string;
  readonly supplierOfferId: string | null;
  readonly supplierRateKey: string | null;
  readonly supplierNetAmountMinor: number | null;
  readonly expiresAt: Date;
};

type ProviderCheckOutcome =
  | { readonly kind: "ok"; readonly terms: QuoteTerms }
  | { readonly kind: "unavailable" }
  | { readonly kind: "error" };

type TimedResult<T> = { readonly kind: "result"; readonly value: T } | { readonly kind: "timeout" };

/**
 * Quote lifecycle: revalidates a persisted offer against the inventory source before payment,
 * surfaces supplier price changes for explicit acceptance and keeps booked snapshots immutable.
 * Raw supplier rate keys never leave this service's persistence boundary.
 */
@Injectable()
export class QuotesService {
  private readonly logger = new Logger(QuotesService.name);

  constructor(
    private readonly offers: OffersRepository,
    private readonly suppliers: SuppliersRepository,
    private readonly adapters: SupplierAdapterRegistry,
    private readonly pricing: PricingService,
    private readonly providers: InventoryProviderRegistry,
    private readonly config: ConfigService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get ttlMs(): number {
    return (this.config.get<number>("inventory.offerTtlMinutes") ?? 15) * MINUTE_MS;
  }

  private get recheckThresholdMs(): number {
    return (this.config.get<number>("inventory.quoteRecheckThresholdSeconds") ?? 300) * 1_000;
  }

  private get checkTimeoutMs(): number {
    return this.config.get<number>("inventory.quoteCheckTimeoutMs") ?? 10_000;
  }

  /**
   * `POST /api/v1/quotes`: checks the quote with its provider. A price change is held as a
   * pending proposal until the guest confirms it with `acceptPriceChange: true`.
   */
  async checkQuote(
    offerId: string,
    userId: string,
    acceptPriceChange = false,
  ): Promise<QuoteResponse> {
    const row = await this.offers.findById(offerId);
    if (!row) throw new NotFoundException("Offer not found");
    const offer = toOfferSnapshot(row);
    if (offer.createdByUserId !== userId) {
      throw new ForbiddenException("This offer belongs to another guest");
    }

    const now = this.clock.now();
    this.assertUsable(offer, now);

    if (offer.quoteStatus === "price_changed" && !acceptPriceChange) {
      return this.priceChangedResponse(offer, now);
    }

    const outcome = await this.checkWithProvider(offer, now);
    if (outcome.kind === "unavailable") {
      await this.markSoldOut(offer, now);
      throw new ConflictException("This offer is no longer available; request a fresh quote");
    }
    if (outcome.kind === "error") {
      throw new BadGatewayException("The provider could not confirm this quote; try again");
    }

    const fresh = outcome.terms;
    if (fresh.expiresAt.getTime() <= now.getTime()) {
      await this.markSoldOut(offer, now);
      throw new ConflictException("This offer is no longer available; request a fresh quote");
    }

    const current = termsFromOffer(offer);

    if (offer.quoteStatus === "price_changed" && acceptPriceChange && offer.pendingQuote) {
      const pending = termsFromPending(offer, offer.pendingQuote);
      if (sameCommercialTerms(pending, fresh) || sameCommercialTerms(current, fresh)) {
        const updated = await this.persistActive(offer, fresh, now);
        return this.activeResponse(updated, now);
      }
      const updated = await this.persistPriceChanged(offer, fresh, now);
      return this.priceChangedResponse(updated, now);
    }

    if (sameCommercialTerms(current, fresh)) {
      const updated = await this.persistActive(offer, fresh, now);
      return this.activeResponse(updated, now);
    }

    const updated = await this.persistPriceChanged(offer, fresh, now);
    return this.priceChangedResponse(updated, now);
  }

  /**
   * Booking guard: a fresh active quote books without a provider call; older quotes are rechecked
   * with the provider first. Drift and sold-out outcomes persist and fail with 409 before any
   * booking or PaymentIntent is created.
   */
  async revalidateForBooking(offer: OfferSnapshot): Promise<OfferSnapshot> {
    const now = this.clock.now();
    this.assertUsable(offer, now);
    if (offer.quoteStatus === "price_changed") {
      throw new ConflictException(
        "This offer price has changed; review and accept the new price before booking",
      );
    }

    const checkedAt = offer.quoteCheckedAt ?? offer.createdAt;
    if (now.getTime() - checkedAt.getTime() < this.recheckThresholdMs) {
      return offer;
    }

    const outcome = await this.checkWithProvider(offer, now);
    if (outcome.kind === "unavailable") {
      await this.markSoldOut(offer, now);
      throw new ConflictException("This offer is no longer available; request a fresh quote");
    }
    if (outcome.kind === "error") {
      throw new BadGatewayException("The provider could not confirm this quote; try again");
    }

    const fresh = outcome.terms;
    if (fresh.expiresAt.getTime() <= now.getTime()) {
      await this.markSoldOut(offer, now);
      throw new ConflictException("This offer is no longer available; request a fresh quote");
    }

    if (!sameCommercialTerms(termsFromOffer(offer), fresh)) {
      await this.persistPriceChanged(offer, fresh, now);
      throw new ConflictException(
        `This offer price has changed to ${formatMoney(fresh.totalAmountMinor, fresh.currencyCode)}; ` +
          "review and accept the new price before booking",
      );
    }

    return this.persistActive(offer, fresh, now);
  }

  private assertUsable(offer: OfferSnapshot, now: Date): void {
    if (offer.expiresAt.getTime() <= now.getTime()) {
      throw new ConflictException("This offer has expired; request a fresh quote");
    }
    if (offer.quoteStatus === "sold_out") {
      throw new ConflictException("This offer is no longer available; request a fresh quote");
    }
  }

  private async checkWithProvider(offer: OfferSnapshot, now: Date): Promise<ProviderCheckOutcome> {
    if (offer.source === "supplier" && offer.supplierId) {
      const detail = await this.suppliers.findByKey(offer.supplierId);
      if (detail) return this.checkSupplierAdapter(offer, detail, now);
    }

    try {
      const provider = this.providers.get(offer.source);
      const quoted = await provider.quote(offer, { now });
      return { kind: "ok", terms: termsFromDraft(quoted, offer, now, this.ttlMs) };
    } catch (error) {
      this.logger.warn(
        `Quote refresh failed for ${offer.source} inventory (${
          error instanceof Error ? error.name : "unknown"
        })`,
      );
      return { kind: "error" };
    }
  }

  private async checkSupplierAdapter(
    offer: OfferSnapshot,
    detail: SupplierDetail,
    now: Date,
  ): Promise<ProviderCheckOutcome> {
    const supplierKey = offer.supplierId ?? detail.supplier.key;
    const environment =
      this.config.get<string>("nodeEnv") === "production" ? "production" : "sandbox";

    let result: SupplierCheckRateResult;
    try {
      const requestOffer = this.toSupplierOffer(offer, supplierKey);
      const adapter = await this.adapters.getAdapter(detail.supplier.id, environment);
      const timed = await this.withTimeout((signal) =>
        adapter.checkRate({ offer: requestOffer }, { signal }),
      );
      if (timed.kind === "timeout") {
        this.logger.warn(`Supplier checkRate timed out for ${supplierKey}`);
        return { kind: "error" };
      }
      result = timed.value;
    } catch (error) {
      if (isDefinitiveSupplierError(error)) return { kind: "unavailable" };
      this.logger.warn(
        `Supplier checkRate failed for ${supplierKey} (${operationErrorCategory(error)})`,
      );
      return { kind: "error" };
    }

    if (!result.available) return { kind: "unavailable" };

    try {
      return {
        kind: "ok",
        terms: await this.termsFromSupplierOffer(offer, supplierKey, result.offer, now),
      };
    } catch (error) {
      this.logger.warn(
        `Supplier checkRate returned unusable terms for ${supplierKey} (${
          error instanceof Error ? error.name : "unknown"
        })`,
      );
      return { kind: "error" };
    }
  }

  private toSupplierOffer(offer: OfferSnapshot, supplierKey: string): SupplierOffer {
    const selected =
      offer.rateOptions.find((option) => option.id === offer.selectedRateOptionId) ??
      offer.rateOptions[0];
    const policy = readCancellationPolicy(offer.cancellationPolicy);
    if (!policy) throw new Error("Stored cancellation policy is invalid");

    const netAmountMinor = offer.supplierNetAmountMinor ?? supplierNetFromPrice(offer.price);
    const priceSnapshot = offer.price as unknown as Record<string, unknown>;
    const rateKey = offer.supplierRateKey ?? offer.supplierOfferId ?? "";
    if (!rateKey) throw new Error("Stored supplier quote has no rate key");

    return {
      supplierId: supplierKey,
      hotelId: offer.hotelId,
      rateKey: { token: rateKey, expiresAt: offer.expiresAt },
      checkIn: offer.checkIn,
      checkOut: offer.checkOut,
      occupancy: { adultCount: offer.adultCount, childCount: offer.childCount },
      boardBasis: selected?.boardBasis ?? "room_only",
      price: {
        currency: offer.price.currency as SupplierOffer["price"]["currency"],
        netAmountMinor,
        taxesMinor: readMinor(priceSnapshot, "taxesMinor"),
        feesMinor: readMinor(priceSnapshot, "feesMinor"),
      },
      cancellationPolicy: policy,
      expiresAt: offer.expiresAt,
      ...(offer.metadata ? { metadata: offer.metadata } : {}),
    };
  }

  private async termsFromSupplierOffer(
    offer: OfferSnapshot,
    supplierKey: string,
    checked: SupplierOffer,
    now: Date,
  ): Promise<QuoteTerms> {
    if (!checked || checked.price.currency !== "GBP") {
      throw new Error("Supplier returned an unsupported currency");
    }
    if (
      !Number.isSafeInteger(checked.price.netAmountMinor) ||
      checked.price.netAmountMinor < 0 ||
      !Number.isSafeInteger(checked.price.taxesMinor) ||
      checked.price.taxesMinor < 0 ||
      !Number.isSafeInteger(checked.price.feesMinor) ||
      checked.price.feesMinor < 0
    ) {
      throw new Error("Supplier returned invalid pricing amounts");
    }

    const policy = readCancellationPolicy(checked.cancellationPolicy);
    if (!policy) throw new Error("Supplier returned an invalid cancellation policy");

    const token = checked.rateKey?.token;
    if (!token) throw new Error("Supplier returned a quote without a rate key");

    const currentSelected =
      offer.rateOptions.find((option) => option.id === offer.selectedRateOptionId) ??
      offer.rateOptions[0];
    const optionId =
      currentSelected?.boardBasis === checked.boardBasis
        ? currentSelected.id
        : `supplier-${checked.boardBasis}`;

    const price = await this.pricing.quoteSupplierNet({
      netAmountMinor: checked.price.netAmountMinor,
      taxesMinor: checked.price.taxesMinor,
      feesMinor: checked.price.feesMinor,
      checkIn: offer.checkIn,
      checkOut: offer.checkOut,
      now,
      context: { supplierId: supplierKey, hotelId: offer.hotelId },
    });

    const rateOption: RateOption = {
      id: optionId,
      boardBasis: checked.boardBasis,
      occupancy: {
        adultCount: checked.occupancy?.adultCount ?? offer.adultCount,
        childCount: checked.occupancy?.childCount ?? offer.childCount,
      },
      price,
      cancellationPolicy: policy,
    };

    const expiry =
      validDate(checked.rateKey.expiresAt) ?? validDate(checked.expiresAt) ?? offer.expiresAt;
    const expiresAt = new Date(Math.min(expiry.getTime(), now.getTime() + this.ttlMs));

    return {
      currencyCode: price.currency,
      totalAmountMinor: price.totalMinor,
      priceSnapshot: price as unknown as Record<string, unknown>,
      cancellationPolicySnapshot: policy as unknown as Record<string, unknown>,
      rateOptions: [rateOption],
      selectedRateOptionId: optionId,
      supplierOfferId: token,
      supplierRateKey: token,
      supplierNetAmountMinor: checked.price.netAmountMinor,
      expiresAt,
    };
  }

  private async withTimeout<T>(
    operation: (signal: AbortSignal) => Promise<T>,
  ): Promise<TimedResult<T>> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<TimedResult<T>>((resolve) => {
      timer = setTimeout(() => {
        controller.abort(new Error("quote_check_timeout"));
        resolve({ kind: "timeout" });
      }, this.checkTimeoutMs);
    });
    try {
      const work = operation(controller.signal).then((value): TimedResult<T> => ({
        kind: "result",
        value,
      }));
      return await Promise.race([work, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async persistActive(
    offer: OfferSnapshot,
    terms: QuoteTerms,
    now: Date,
  ): Promise<OfferSnapshot> {
    const updated = await this.offers.updateQuote(offer.id, offer.quoteVersion, {
      totalAmountMinor: terms.totalAmountMinor,
      currencyCode: terms.currencyCode,
      priceSnapshot: terms.priceSnapshot,
      cancellationPolicySnapshot: terms.cancellationPolicySnapshot,
      rateOptions: terms.rateOptions as unknown as Record<string, unknown>[],
      selectedRateOptionId: terms.selectedRateOptionId,
      supplierOfferId: terms.supplierOfferId,
      supplierRateKey: terms.supplierRateKey,
      supplierNetAmountMinor: terms.supplierNetAmountMinor,
      expiresAt: terms.expiresAt,
      quoteStatus: "active",
      quoteCheckedAt: now,
      pendingQuote: null,
    });
    if (!updated) {
      throw new ConflictException("The quote changed while it was being checked; retry");
    }
    return toOfferSnapshot(updated);
  }

  private async persistPriceChanged(
    offer: OfferSnapshot,
    fresh: QuoteTerms,
    now: Date,
  ): Promise<OfferSnapshot> {
    const updated = await this.offers.updateQuote(offer.id, offer.quoteVersion, {
      totalAmountMinor: offer.price.totalMinor,
      currencyCode: offer.price.currency,
      priceSnapshot: offer.price as unknown as Record<string, unknown>,
      cancellationPolicySnapshot: offer.cancellationPolicy as unknown as Record<string, unknown>,
      rateOptions: offer.rateOptions as unknown as Record<string, unknown>[],
      selectedRateOptionId: offer.selectedRateOptionId,
      supplierOfferId: offer.supplierOfferId ?? null,
      supplierRateKey: offer.supplierRateKey,
      supplierNetAmountMinor: offer.supplierNetAmountMinor,
      expiresAt: offer.expiresAt,
      quoteStatus: "price_changed",
      quoteCheckedAt: now,
      pendingQuote: pendingFromTerms(fresh) as unknown as Record<string, unknown>,
    });
    if (!updated) {
      throw new ConflictException("The quote changed while it was being checked; retry");
    }
    return toOfferSnapshot(updated);
  }

  private async markSoldOut(offer: OfferSnapshot, now: Date): Promise<void> {
    const updated = await this.offers.updateQuote(offer.id, offer.quoteVersion, {
      totalAmountMinor: offer.price.totalMinor,
      currencyCode: offer.price.currency,
      priceSnapshot: offer.price as unknown as Record<string, unknown>,
      cancellationPolicySnapshot: offer.cancellationPolicy as unknown as Record<string, unknown>,
      rateOptions: offer.rateOptions as unknown as Record<string, unknown>[],
      selectedRateOptionId: offer.selectedRateOptionId,
      supplierOfferId: offer.supplierOfferId ?? null,
      supplierRateKey: offer.supplierRateKey,
      supplierNetAmountMinor: offer.supplierNetAmountMinor,
      expiresAt: offer.expiresAt,
      quoteStatus: "sold_out",
      quoteCheckedAt: now,
      pendingQuote: null,
    });
    if (!updated) {
      throw new ConflictException("The quote changed while it was being checked; retry");
    }
  }

  private activeResponse(offer: OfferSnapshot, now: Date): QuoteResponse {
    return {
      id: offer.id,
      status: "active",
      requiresAcceptance: false,
      offer: toOfferResponse(offer),
      proposedOffer: null,
      checkedAt: (offer.quoteCheckedAt ?? now).toISOString(),
    };
  }

  private priceChangedResponse(offer: OfferSnapshot, now: Date): QuoteResponse {
    const pending = offer.pendingQuote;
    if (!pending) {
      return this.activeResponse(offer, now);
    }
    const proposed: OfferSnapshot = {
      ...offer,
      price: pending.priceSnapshot as unknown as OfferSnapshot["price"],
      cancellationPolicy:
        pending.cancellationPolicySnapshot as unknown as OfferSnapshot["cancellationPolicy"],
      rateOptions: pending.rateOptions,
      selectedRateOptionId: pending.selectedRateOptionId,
      expiresAt: new Date(pending.expiresAt),
    };
    return {
      id: offer.id,
      status: "price_changed",
      requiresAcceptance: true,
      offer: toOfferResponse(offer),
      proposedOffer: toOfferResponse(proposed),
      checkedAt: (offer.quoteCheckedAt ?? now).toISOString(),
    };
  }
}

function termsFromOffer(offer: OfferSnapshot): QuoteTerms {
  return {
    currencyCode: offer.price.currency,
    totalAmountMinor: offer.price.totalMinor,
    priceSnapshot: offer.price as unknown as Record<string, unknown>,
    cancellationPolicySnapshot: offer.cancellationPolicy as unknown as Record<string, unknown>,
    rateOptions: offer.rateOptions,
    selectedRateOptionId: offer.selectedRateOptionId,
    supplierOfferId: offer.supplierOfferId ?? null,
    supplierRateKey: offer.supplierRateKey,
    supplierNetAmountMinor: offer.supplierNetAmountMinor,
    expiresAt: offer.expiresAt,
  };
}

function termsFromPending(offer: OfferSnapshot, pending: PendingQuoteData): QuoteTerms {
  return {
    currencyCode: pending.currencyCode,
    totalAmountMinor: pending.totalAmountMinor,
    priceSnapshot: pending.priceSnapshot,
    cancellationPolicySnapshot: pending.cancellationPolicySnapshot,
    rateOptions: pending.rateOptions,
    selectedRateOptionId: pending.selectedRateOptionId,
    supplierOfferId: pending.supplierRateKey,
    supplierRateKey: pending.supplierRateKey,
    supplierNetAmountMinor: pending.supplierNetAmountMinor,
    expiresAt: new Date(pending.expiresAt),
  };
}

function termsFromDraft(
  draft: OfferDraft,
  offer: OfferSnapshot,
  now: Date,
  ttlMs: number,
): QuoteTerms {
  const price = draft.price;
  const rawPolicy = draft.cancellationPolicy;
  const policy = readCancellationPolicy(rawPolicy);
  if (!policy) throw new Error("Provider returned an invalid cancellation policy");

  const rawExpiry = validDate(draft.expiresAt) ?? offer.expiresAt;
  const expiresAt = new Date(Math.min(rawExpiry.getTime(), now.getTime() + ttlMs));
  const isSupplier = draft.source === "supplier";
  const supplierRateKey = isSupplier
    ? (draft.supplierRateKey ?? offer.supplierRateKey ?? draft.supplierOfferId ?? null)
    : null;
  const supplierOfferId = isSupplier
    ? (draft.supplierOfferId ?? offer.supplierOfferId ?? supplierRateKey)
    : null;
  const supplierNetAmountMinor = isSupplier
    ? (draft.supplierNetAmountMinor ?? supplierNetFromPrice(price))
    : null;

  return {
    currencyCode: price.currency,
    totalAmountMinor: price.totalMinor,
    priceSnapshot: price as unknown as Record<string, unknown>,
    cancellationPolicySnapshot: policy as unknown as Record<string, unknown>,
    rateOptions: draft.rateOptions,
    selectedRateOptionId: draft.selectedRateOptionId,
    supplierOfferId,
    supplierRateKey,
    supplierNetAmountMinor,
    expiresAt,
  };
}

function pendingFromTerms(terms: QuoteTerms): PendingQuoteData {
  return {
    priceSnapshot: terms.priceSnapshot,
    cancellationPolicySnapshot: terms.cancellationPolicySnapshot,
    rateOptions: terms.rateOptions,
    selectedRateOptionId: terms.selectedRateOptionId,
    totalAmountMinor: terms.totalAmountMinor,
    currencyCode: terms.currencyCode,
    supplierNetAmountMinor: terms.supplierNetAmountMinor,
    supplierRateKey: terms.supplierRateKey,
    expiresAt: terms.expiresAt.toISOString(),
  };
}

function sameCommercialTerms(left: QuoteTerms, right: QuoteTerms): boolean {
  if (left.currencyCode !== right.currencyCode) return false;
  if (left.totalAmountMinor !== right.totalAmountMinor) return false;
  if (left.supplierNetAmountMinor !== right.supplierNetAmountMinor) return false;
  for (const field of ["taxesMinor", "feesMinor", "subtotalMinor"] as const) {
    if (
      readOptionalMinor(left.priceSnapshot, field) !== readOptionalMinor(right.priceSnapshot, field)
    ) {
      return false;
    }
  }
  if (
    stableValue(left.cancellationPolicySnapshot) !== stableValue(right.cancellationPolicySnapshot)
  ) {
    return false;
  }

  const leftSelected = selectedRateOption(left);
  const rightSelected = selectedRateOption(right);
  if ((leftSelected?.boardBasis ?? null) !== (rightSelected?.boardBasis ?? null)) return false;
  if (
    (leftSelected?.occupancy.adultCount ?? null) !==
      (rightSelected?.occupancy.adultCount ?? null) ||
    (leftSelected?.occupancy.childCount ?? null) !== (rightSelected?.occupancy.childCount ?? null)
  ) {
    return false;
  }
  return true;
}

function selectedRateOption(terms: QuoteTerms): RateOption | undefined {
  return (
    terms.rateOptions.find((option) => option.id === terms.selectedRateOptionId) ??
    terms.rateOptions[0]
  );
}

function stableValue(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableValue).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableValue(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function readMinor(record: Record<string, unknown>, field: string): number {
  const value = record[field];
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function readOptionalMinor(record: Record<string, unknown>, field: string): number | undefined {
  const value = record[field];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function validDate(value: unknown): Date | undefined {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value;
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  }
  return undefined;
}

function formatMoney(amountMinor: number, currency: string): string {
  return `${currency} ${(amountMinor / 100).toFixed(2)}`;
}
