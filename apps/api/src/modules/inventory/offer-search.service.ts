import { createHash } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  PRICING_CURRENCY,
  type OfferSearchItem,
  type OfferSearchResponse,
  type OfferSupplierInfo,
  type OfferSupplierStatus,
  type OfferSupplierStatusValue,
} from "@hotel-booking/contracts";
import {
  operationErrorCategory,
  type SupplierOffer,
  type SupplierSearchRequest,
} from "@hotel-booking/supplier-kit";
import { CLOCK, type Clock } from "../../common/clock";
import { ValidationFailedException } from "../../common/errors/validation-failed.exception";
import { encodeScopedCursor, readNumberCursor } from "../../common/pagination/sorted-cursor";
import { pageSize } from "../../common/pagination/cursor-page";
import { isUuid } from "../../common/utils/uuid";
import { HotelsRepository, type HotelRecord } from "../../database/repositories/hotels.repository";
import {
  SuppliersRepository,
  type Supplier,
} from "../../database/repositories/supplier.repository";
import { validateStay } from "../../domain/bookings/stay-validation";
import type { OfferDraft, OfferSnapshot, RateOption } from "../../domain/inventory/offer";
import { SupplierAdapterRegistry } from "../suppliers/supplier-adapter.registry";
import type { SearchOffersQueryDto } from "./dto/search-offers-query.dto";
import { InventoryProviderRegistry } from "./inventory-provider.registry";
import { toOfferResponse } from "./offer-response";
import { OffersService } from "./offers.service";
import { PricingService } from "../pricing/pricing.service";

type SearchContext = {
  hotelId?: string;
  destination?: string;
  checkIn: string;
  checkOut: string;
  adultCount: number;
  childCount: number;
  currency: string;
  userId: string;
  now: Date;
};

type SupplierCallOutcome = {
  status: OfferSupplierStatusValue;
  latencyMs: number;
  offers: readonly SupplierOffer[];
};

type CachedSearch = {
  expiresAt: number;
  generatedAt: string;
  partial: boolean;
  suppliers: OfferSupplierStatus[];
  items: OfferSearchItem[];
};

const CANCELLATION_POLICY_SEPARATOR = "|";

/**
 * Hook point for canonical hotel resolution. Until M5 mapping tables exist, the default only maps
 * supplier hotel ids that are already canonical active hotel UUIDs; everything else is skipped
 * rather than persisted against a guessed hotel.
 */
@Injectable()
export class CanonicalHotelMapper {
  constructor(private readonly hotels: HotelsRepository) {}

  async resolve(_supplierKey: string, supplierHotelId: string): Promise<HotelRecord | null> {
    if (!isUuid(supplierHotelId)) return null;
    const hotel = await this.hotels.findById(supplierHotelId);
    if (!hotel || hotel.status !== "active") return null;
    return hotel;
  }
}

/**
 * Deduplication hook for offers that resolve to the same canonical hotel and stay. Managed offers
 * always remain; supplier offers with identical hotel, board, stay, occupancy, currency and
 * cancellation terms collapse to the cheapest one (ties prefer the lower supplier key).
 */
export function dedupeIdenticalOffers(items: readonly OfferSearchItem[]): OfferSearchItem[] {
  const managed = items.filter((item) => item.source !== "supplier" || !item.supplier);
  const bestByKey = new Map<string, OfferSearchItem>();

  for (const item of items) {
    if (item.source !== "supplier" || !item.supplier) continue;
    const key = supplierDedupeKey(item);
    const existing = bestByKey.get(key);
    if (!existing || isPreferredOffer(item, existing)) {
      bestByKey.set(key, item);
    }
  }

  return [...managed, ...bestByKey.values()];
}

function supplierDedupeKey(item: OfferSearchItem): string {
  const policy = item.cancellationPolicy;
  const penalty = policy.penalty;
  const penaltyValue =
    penalty.type === "percent"
      ? `percent:${penalty.percent}`
      : penalty.type === "nights"
        ? `nights:${penalty.nights}`
        : "full";
  return [
    item.hotelId,
    item.boardBasis,
    item.checkIn,
    item.checkOut,
    item.adultCount,
    item.childCount,
    item.currency,
    policy.freeCancelHoursBeforeArrival ?? "none",
    penaltyValue,
    policy.source,
  ].join(CANCELLATION_POLICY_SEPARATOR);
}

function isPreferredOffer(candidate: OfferSearchItem, existing: OfferSearchItem): boolean {
  if (candidate.totalMinor !== existing.totalMinor)
    return candidate.totalMinor < existing.totalMinor;
  const candidateSupplier = candidate.supplier?.id ?? "";
  const existingSupplier = existing.supplier?.id ?? "";
  if (candidateSupplier !== existingSupplier) return candidateSupplier < existingSupplier;
  return candidate.id < existing.id;
}

/**
 * Concurrent search orchestrator. Fans out to eligible suppliers with bounded budgets and
 * AbortSignal cancellation, merges own inventory, prices supplier nets through the pricing engine,
 * persists every returned result as a guest-owned frozen quote, dedupes through the canonical-hotel
 * hook and caches assembled result sets by user + search key.
 */
@Injectable()
export class OfferSearchService {
  private readonly logger = new Logger(OfferSearchService.name);
  private readonly cache = new Map<string, CachedSearch>();

  constructor(
    private readonly config: ConfigService,
    private readonly suppliers: SuppliersRepository,
    private readonly adapters: SupplierAdapterRegistry,
    private readonly hotels: HotelsRepository,
    private readonly providers: InventoryProviderRegistry,
    private readonly pricing: PricingService,
    private readonly offers: OffersService,
    private readonly canonicalHotels: CanonicalHotelMapper,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get perSupplierBudgetMs(): number {
    return this.config.get<number>("search.perSupplierBudgetMs") ?? 4_000;
  }

  private get globalBudgetMs(): number {
    return this.config.get<number>("search.globalBudgetMs") ?? 6_000;
  }

  private get maxSuppliers(): number {
    return this.config.get<number>("search.maxSuppliers") ?? 10;
  }

  private get maxHotels(): number {
    return this.config.get<number>("search.maxHotels") ?? 20;
  }

  private get cacheTtlMs(): number {
    return this.config.get<number>("search.cacheTtlMs") ?? 30_000;
  }

  private get cacheMaxEntries(): number {
    return this.config.get<number>("search.cacheMaxEntries") ?? 200;
  }

  private get maxNights(): number {
    return this.config.get<number>("booking.maxNights") ?? 30;
  }

  async search(query: SearchOffersQueryDto, userId: string): Promise<OfferSearchResponse> {
    const checkIn = query.checkIn;
    const checkOut = query.checkOut;
    const adultCount = query.adultCount ?? 1;
    const childCount = query.childCount ?? 0;
    const currency = (query.currency ?? PRICING_CURRENCY).toUpperCase();
    const sortOption = query.sortOption ?? "priceAsc";
    const destination = query.destination?.trim() || undefined;

    if (currency !== PRICING_CURRENCY) {
      throw new ValidationFailedException([
        { field: "currency", message: `only ${PRICING_CURRENCY} is supported` },
      ]);
    }
    if (
      query.minPrice !== undefined &&
      query.maxPrice !== undefined &&
      query.minPrice > query.maxPrice
    ) {
      throw new ValidationFailedException([
        { field: "maxPrice", message: "maxPrice must be greater than or equal to minPrice" },
      ]);
    }

    const stayErrors = validateStay(
      {
        checkIn: `${checkIn}T00:00:00.000Z`,
        checkOut: `${checkOut}T00:00:00.000Z`,
        adultCount,
        childCount,
      },
      { adultCount: 50, childCount: 50, maxNights: this.maxNights },
      this.clock.now(),
    );
    if (stayErrors.length > 0) throw new ValidationFailedException(stayErrors);

    const cacheKey = this.searchCacheKey({
      userId,
      hotelId: query.hotelId ?? null,
      destination: destination?.toLowerCase() ?? null,
      checkIn,
      checkOut,
      adultCount,
      childCount,
      currency,
    });
    const cached = this.readCache(cacheKey);
    if (cached) {
      return this.respond(
        cached.items,
        cached.suppliers,
        cached.partial,
        true,
        cached.generatedAt,
        query,
        sortOption,
      );
    }

    const now = this.clock.now();
    const startedAt = Date.now();
    const globalDeadline = startedAt + this.globalBudgetMs;
    const context: SearchContext = {
      ...(query.hotelId ? { hotelId: query.hotelId } : {}),
      ...(destination ? { destination } : {}),
      checkIn,
      checkOut,
      adultCount,
      childCount,
      currency,
      userId,
      now,
    };
    const environment =
      this.config.get<string>("nodeEnv") === "production" ? "production" : "sandbox";
    const eligible = await this.suppliers.listEligibleForSearch({
      environment,
      currency,
      limit: this.maxSuppliers,
    });
    const supplierRequest: SupplierSearchRequest = {
      ...(context.hotelId ? { hotelId: context.hotelId } : {}),
      ...(context.destination ? { destination: context.destination } : {}),
      checkIn,
      checkOut,
      occupancy: { adultCount, childCount },
      currency: currency as SupplierSearchRequest["currency"],
    };

    const managedTask = this.collectManagedOffers(query, context);
    const supplierTasks = eligible.map((entry) =>
      this.callSupplier(
        entry.supplier,
        entry.configuration.environment as "sandbox" | "production",
        supplierRequest,
        globalDeadline,
      ),
    );
    const [managedResult, ...supplierResults] = await Promise.allSettled([
      managedTask,
      ...supplierTasks,
    ]);
    if (managedResult.status === "rejected") {
      throw managedResult.reason;
    }

    const supplierEntries = eligible.map((entry, index) => {
      const result = supplierResults[index];
      const outcome: SupplierCallOutcome =
        result?.status === "fulfilled"
          ? result.value
          : { status: "error", latencyMs: 0, offers: [] };
      return { supplier: entry.supplier, outcome };
    });

    const mappedSuppliers = await Promise.all(
      supplierEntries.map(async ({ supplier, outcome }) => {
        const items =
          outcome.status === "ok" && outcome.offers.length > 0
            ? await this.persistSupplierOffers(supplier, outcome.offers, context)
            : [];
        const status: OfferSupplierStatus = {
          supplierId: supplier.key,
          supplierName: supplier.name,
          status: outcome.status === "ok" && items.length === 0 ? "empty" : outcome.status,
          latencyMs: outcome.latencyMs,
          offerCount: items.length,
        };
        return { items, status };
      }),
    );

    const supplierStatuses = mappedSuppliers.map((entry) => entry.status);
    const supplierItems = mappedSuppliers.flatMap((entry) => entry.items);
    const merged = dedupeIdenticalOffers([...managedResult.value, ...supplierItems]);
    const partial = supplierStatuses.some(
      (status) => status.status === "timeout" || status.status === "error",
    );
    const generatedAt = now.toISOString();

    this.writeCache(cacheKey, {
      expiresAt: now.getTime() + this.cacheTtlMs,
      generatedAt,
      partial,
      suppliers: supplierStatuses,
      items: merged,
    });

    return this.respond(merged, supplierStatuses, partial, false, generatedAt, query, sortOption);
  }

  private async callSupplier(
    supplier: Supplier,
    environment: "sandbox" | "production",
    request: SupplierSearchRequest,
    globalDeadline: number,
  ): Promise<SupplierCallOutcome> {
    const startedAt = Date.now();
    const controller = new AbortController();
    const remaining = Math.max(1, globalDeadline - startedAt);
    const timeoutMs = Math.max(1, Math.min(this.perSupplierBudgetMs, remaining));
    let timer: ReturnType<typeof setTimeout> | undefined;

    const timeout = new Promise<{ kind: "timeout" }>((resolve) => {
      timer = setTimeout(() => {
        controller.abort(new Error("search_budget_exceeded"));
        resolve({ kind: "timeout" });
      }, timeoutMs);
    });

    try {
      const work = (async () => {
        const adapter = await this.adapters.getAdapter(supplier.id, environment);
        const offers = await adapter.searchAvailability(request, { signal: controller.signal });
        return { kind: "offers" as const, offers };
      })();
      const outcome = await Promise.race([work, timeout]);
      if (outcome.kind === "timeout") {
        return { status: "timeout", latencyMs: Date.now() - startedAt, offers: [] };
      }
      const offers = Array.isArray(outcome.offers) ? outcome.offers : [];
      return {
        status: offers.length === 0 ? "empty" : "ok",
        latencyMs: Date.now() - startedAt,
        offers,
      };
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      if (controller.signal.aborted) {
        return { status: "timeout", latencyMs, offers: [] };
      }
      this.logger.warn(
        `Supplier search failed for ${supplier.key} (${operationErrorCategory(error)})`,
      );
      return { status: "error", latencyMs, offers: [] };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async persistSupplierOffers(
    supplier: Supplier,
    rawOffers: readonly SupplierOffer[],
    context: SearchContext,
  ): Promise<OfferSearchItem[]> {
    const items: OfferSearchItem[] = [];
    for (const raw of rawOffers) {
      try {
        if (raw.price.currency !== context.currency) continue;
        if (!raw.rateKey?.token || !raw.rateKey?.expiresAt) continue;
        const hotel = await this.canonicalHotels.resolve(supplier.key, raw.hotelId);
        if (!hotel) continue;
        const expiresAt = raw.expiresAt instanceof Date ? raw.expiresAt : new Date(raw.expiresAt);
        if (Number.isNaN(expiresAt.getTime())) continue;

        const price = await this.pricing.quoteSupplierNet({
          netAmountMinor: raw.price.netAmountMinor,
          taxesMinor: raw.price.taxesMinor,
          feesMinor: raw.price.feesMinor,
          checkIn: context.checkIn,
          checkOut: context.checkOut,
          now: context.now,
          context: { supplierId: supplier.key, hotelId: hotel.id },
        });
        const optionId = `supplier-${raw.boardBasis}`;
        const rateOption: RateOption = {
          id: optionId,
          boardBasis: raw.boardBasis,
          occupancy: { adultCount: context.adultCount, childCount: context.childCount },
          price,
          cancellationPolicy: raw.cancellationPolicy,
        };
        const draft: OfferDraft = {
          source: "supplier",
          hotelId: hotel.id,
          supplierId: supplier.key,
          supplierOfferId: raw.rateKey.token,
          supplierRateKey: raw.rateKey.token,
          supplierNetAmountMinor: raw.price.netAmountMinor,
          checkIn: context.checkIn,
          checkOut: context.checkOut,
          adultCount: context.adultCount,
          childCount: context.childCount,
          rateOptions: [rateOption],
          selectedRateOptionId: optionId,
          price,
          cancellationPolicy: raw.cancellationPolicy,
          expiresAt,
          metadata: { provider: supplier.key, boardBasis: raw.boardBasis },
        };
        const snapshot = await this.offers.createQuoteFromDraft(draft, context.userId, context.now);
        items.push(this.toSearchItem(snapshot, hotel, { id: supplier.key, name: supplier.name }));
      } catch (error) {
        this.logger.warn(
          `Skipping a supplier offer from ${supplier.key} after ${
            error instanceof Error ? error.name : "an error"
          }`,
        );
      }
    }
    return items;
  }

  private async collectManagedOffers(
    query: SearchOffersQueryDto,
    context: SearchContext,
  ): Promise<OfferSearchItem[]> {
    const candidateHotels = await this.candidateHotels(query, context.destination);
    if (candidateHotels.length === 0) return [];
    const provider = this.providers.get("managed");
    const items: OfferSearchItem[] = [];
    for (const hotel of candidateHotels) {
      let drafts: OfferDraft[];
      try {
        drafts = await provider.search({
          hotelId: hotel.id,
          checkIn: `${context.checkIn}T00:00:00.000Z`,
          checkOut: `${context.checkOut}T00:00:00.000Z`,
          adultCount: context.adultCount,
          childCount: context.childCount,
        });
      } catch {
        continue;
      }
      for (const draft of drafts) {
        const snapshot = await this.offers.createQuoteFromDraft(draft, context.userId, context.now);
        items.push(this.toSearchItem(snapshot, hotel, null));
      }
    }
    return items;
  }

  private async candidateHotels(
    query: SearchOffersQueryDto,
    destination: string | undefined,
  ): Promise<HotelRecord[]> {
    if (query.hotelId) {
      const hotel = await this.hotels.findById(query.hotelId);
      return hotel && hotel.status === "active" ? [hotel] : [];
    }
    if (destination) {
      return this.hotels.searchPage({ destination }, { limit: this.maxHotels });
    }
    return this.hotels.listActivePage({}, { limit: this.maxHotels });
  }

  private toSearchItem(
    snapshot: OfferSnapshot,
    hotel: HotelRecord,
    supplier: OfferSupplierInfo | null,
  ): OfferSearchItem {
    const selected = snapshot.rateOptions.find(
      (option) => option.id === snapshot.selectedRateOptionId,
    );
    return {
      ...toOfferResponse(snapshot),
      source: snapshot.source,
      hotel: {
        id: hotel.id,
        name: hotel.name,
        city: hotel.city,
        country: hotel.country,
        starRating: hotel.starRating,
        imageUrl: hotel.images[0] ?? null,
      },
      supplier,
      boardBasis: selected?.boardBasis ?? "room_only",
    };
  }

  private respond(
    items: readonly OfferSearchItem[],
    suppliers: OfferSupplierStatus[],
    partial: boolean,
    cached: boolean,
    generatedAt: string,
    query: SearchOffersQueryDto,
    sortOption: NonNullable<SearchOffersQueryDto["sortOption"]>,
  ): OfferSearchResponse {
    const limit = pageSize(query);
    const scope = `offers:search:${sortOption}`;
    const cursor = readNumberCursor(query.cursor, scope);
    const sorted = sortOfferItems(filterOfferItems(items, query), sortOption);
    const afterCursor = cursor
      ? sorted.filter((item) => isAfterOfferCursor(item, cursor.value, cursor.id, sortOption))
      : sorted;
    const hasMore = afterCursor.length > limit;
    const data = hasMore ? afterCursor.slice(0, limit) : afterCursor;
    const last = data.at(-1);
    const nextCursor =
      hasMore && last ? encodeScopedCursor(scope, String(last.totalMinor), last.id) : null;
    return {
      data,
      pageInfo: { hasMore, nextCursor },
      partial,
      suppliers,
      cached,
      generatedAt,
    };
  }

  private searchCacheKey(input: {
    userId: string;
    hotelId: string | null;
    destination: string | null;
    checkIn: string;
    checkOut: string;
    adultCount: number;
    childCount: number;
    currency: string;
  }): string {
    return createHash("sha256").update(JSON.stringify(input)).digest("hex");
  }

  private readCache(key: string): CachedSearch | undefined {
    if (this.cacheTtlMs <= 0) return undefined;
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.clock.now().getTime()) {
      this.cache.delete(key);
      return undefined;
    }
    return entry;
  }

  private writeCache(key: string, entry: CachedSearch): void {
    if (this.cacheTtlMs <= 0) return;
    const now = this.clock.now().getTime();
    for (const [cacheKey, cached] of this.cache) {
      if (cached.expiresAt <= now) this.cache.delete(cacheKey);
    }
    this.cache.delete(key);
    while (this.cache.size >= this.cacheMaxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
    this.cache.set(key, entry);
  }
}

function filterOfferItems(
  items: readonly OfferSearchItem[],
  query: SearchOffersQueryDto,
): OfferSearchItem[] {
  const minMinor = query.minPrice === undefined ? undefined : Math.round(query.minPrice * 100);
  const maxMinor = query.maxPrice === undefined ? undefined : Math.round(query.maxPrice * 100);
  return items.filter((item) => {
    if (query.boardBasis && item.boardBasis !== query.boardBasis) return false;
    if (query.source && item.source !== query.source) return false;
    if (minMinor !== undefined && item.totalMinor < minMinor) return false;
    if (maxMinor !== undefined && item.totalMinor > maxMinor) return false;
    return true;
  });
}

function sortOfferItems(
  items: OfferSearchItem[],
  sortOption: NonNullable<SearchOffersQueryDto["sortOption"]>,
): OfferSearchItem[] {
  return [...items].sort((left, right) => {
    if (left.totalMinor !== right.totalMinor) {
      return sortOption === "priceDesc"
        ? right.totalMinor - left.totalMinor
        : left.totalMinor - right.totalMinor;
    }
    return left.id.localeCompare(right.id);
  });
}

function isAfterOfferCursor(
  item: OfferSearchItem,
  cursorValue: number,
  cursorId: string,
  sortOption: NonNullable<SearchOffersQueryDto["sortOption"]>,
): boolean {
  if (sortOption === "priceDesc") {
    return (
      item.totalMinor < cursorValue ||
      (item.totalMinor === cursorValue && item.id.localeCompare(cursorId) > 0)
    );
  }
  return (
    item.totalMinor > cursorValue ||
    (item.totalMinor === cursorValue && item.id.localeCompare(cursorId) > 0)
  );
}
