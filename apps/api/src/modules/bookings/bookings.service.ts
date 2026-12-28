import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { CursorPage } from "@hotel-booking/contracts";
import {
  DEFAULT_MANAGED_CANCELLATION_POLICY,
  quoteCancellation,
  readCancellationPolicy,
  type CancellationQuote,
  type PriceSnapshotNight,
} from "@hotel-booking/pricing";
import { CLOCK, type Clock } from "../../common/clock";
import { UniqueViolationError } from "../../common/errors/postgres-errors";
import { ValidationFailedException } from "../../common/errors/validation-failed.exception";
import { pageOf, pageSize } from "../../common/pagination/cursor-page";
import { readTimestampCursor } from "../../common/pagination/sorted-cursor";
import { isUuid } from "../../common/utils/uuid";
import {
  BookingsRepository,
  type BookingWithPayments,
  type CursorBooking,
} from "../../database/repositories/bookings.repository";
import { currentRequestTransaction } from "../../database/request-transaction";
import { HotelsRepository, type HotelRecord } from "../../database/repositories/hotels.repository";
import { UsersRepository } from "../../database/repositories/users.repository";
import {
  BookingTransitionConflictError,
  type BookingStatus,
} from "../../domain/bookings/booking-state-machine";
import { validateStay } from "../../domain/bookings/stay-validation";
import { PaymentsService } from "../payments/payments.service";
import { NotificationsService } from "../notifications/notifications.service";
import { OffersService } from "../inventory/offers.service";
import { QuotesService } from "../inventory/quotes.service";
import type {
  HotelBookingListQueryDto,
  MyBookingListQueryDto,
} from "./dto/booking-list-queries.dto";
import type { ListBookingsQueryDto } from "./dto/list-bookings-query.dto";
import {
  toBookingDetailResponse,
  toBookingResponse,
  type BookingCreationResponse,
  type BookingDetailResponse,
  type BookingResponse,
} from "./booking-response";
import { CancelBookingDto } from "./dto/cancel-booking.dto";
import { CreateBookingDto } from "./dto/create-booking.dto";
import { ManualBookingActionDto } from "./dto/manual-booking-action.dto";

const CANCELLABLE_STATUSES = new Set([
  "pending_payment",
  "authorized",
  "confirming",
  "confirmed",
  // A failed refund parks the booking here; cancelling again retries the refund.
  "needs_review",
]);

type BookingRow = BookingWithPayments["booking"];

type CancellationPlan = { amountMinor: number; skipped?: string };

type CancellationResult = { refundMinor: number; skipped?: string };

type CancellationOutcome = { result: CancellationResult } | { refundError: string };

type AuthorizationResult = {
  ok: boolean;
  status?: number;
  message?: string;
};

/** Cursor scopes: a tag minted for one list is rejected by every other list. */
const ADMIN_LIST_SCOPE = "bookings:admin";
const HOTEL_LIST_SCOPE = "bookings:hotel";
const MY_LIST_SCOPE = "bookings:mine";

/** One cursor page of bookings, with each row's position taken from its stored sort key. */
const bookingPage = (
  rows: CursorBooking[],
  limit: number,
  scope: string,
): CursorPage<BookingResponse> => {
  const page = pageOf(rows, limit, scope, (row) => ({
    key: row.booking.cursorKey,
    id: row.booking.id,
  }));
  return { data: page.data.map(toBookingResponse), pageInfo: page.pageInfo };
};

@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);

  constructor(
    private readonly bookings: BookingsRepository,
    private readonly hotels: HotelsRepository,
    private readonly users: UsersRepository,
    private readonly payments: PaymentsService,
    private readonly offers: OffersService,
    private readonly quotes: QuotesService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get maxNights(): number {
    return this.config.get<number>("booking.maxNights") ?? 30;
  }

  /** How long a guest has to pay before the expiry job releases the hold. */
  private get paymentHoldMinutes(): number {
    return this.config.get<number>("jobs.paymentHoldMinutes") ?? 30;
  }

  /**
   * Rules that depend on the hotel or on today's date. Field formats are checked earlier by
   * CreateBookingDto. Check-in may be one day before today (UTC) so a guest in a time zone ahead
   * of UTC can still book "today".
   */
  private validateStay(
    dto: CreateBookingDto,
    hotel: Pick<HotelRecord, "adultCount" | "childCount">,
  ) {
    const errors = validateStay(
      dto,
      { adultCount: hotel.adultCount, childCount: hotel.childCount, maxNights: this.maxNights },
      this.clock.now(),
    );
    if (errors.length > 0) {
      throw new ValidationFailedException(errors);
    }
  }

  private async assertCanAccess(
    booking: { ownerUserId: string; hotelId: string },
    userId: string,
  ): Promise<AuthorizationResult> {
    if (booking.ownerUserId === userId) {
      return { ok: true };
    }

    const hotel = await this.hotels.findById(booking.hotelId);
    if (!hotel) {
      return { ok: false, status: 404, message: "Hotel not found" };
    }

    if (hotel.ownerUserId === userId) {
      return { ok: true };
    }

    const user = await this.users.findById(userId);
    if (user?.role === "admin") {
      return { ok: true };
    }

    return { ok: false, status: 403, message: "Access denied" };
  }

  private async assertOwnerOrAdmin(hotelId: string, userId: string) {
    const hotel = await this.hotels.findById(hotelId);
    if (!hotel) {
      throw new NotFoundException("Hotel not found");
    }

    if (hotel.ownerUserId === userId) return;

    const user = await this.users.findById(userId);
    if (user?.role !== "admin") {
      throw new ForbiddenException("Access denied");
    }
  }

  private assertAuthorized(result: AuthorizationResult) {
    if (result.ok) return;
    if (result.status === 404) throw new NotFoundException(result.message);
    if (result.status === 403) throw new ForbiddenException(result.message);
    throw new BadRequestException(result.message);
  }

  /**
   * Creates a booking from a frozen offer. The client supplies the stay (and optionally an
   * `offerId`); money and cancellation terms always come from the offer selected through
   * `OffersService`, never from the client. Without an `offerId` the managed provider produces a
   * fresh offer first, so every booking follows the same path.
   *
   * Replay guards: the HTTP idempotency interceptor returns the stored response for a repeated
   * key, the booking row's partial unique index catches a cleared response, and the unique
   * `offer_id` index catches the same offer being booked twice.
   */
  async create(
    dto: CreateBookingDto,
    userId: string,
    requestId?: string,
    idempotencyKey?: string,
  ): Promise<BookingCreationResponse> {
    if (!idempotencyKey) {
      throw new BadRequestException("Idempotency-Key header is required for this request");
    }

    const hotel = await this.hotels.findById(dto.hotelId);
    if (!hotel) {
      throw new NotFoundException("Hotel not found");
    }
    if (hotel.status !== "active") {
      throw new ConflictException("This hotel is not available for booking");
    }
    this.validateStay(dto, hotel);

    const existing = await this.bookings.findByOwnerAndIdempotencyKey(userId, idempotencyKey);
    if (existing) return this.finishCreation(existing);

    let offer = dto.offerId
      ? await this.offers.findBookable(dto.offerId, userId, {
          hotelId: dto.hotelId,
          checkIn: dto.checkIn,
          checkOut: dto.checkOut,
          adultCount: dto.adultCount,
          childCount: dto.childCount,
        })
      : await this.offers.createOffer(
          {
            hotelId: dto.hotelId,
            checkIn: dto.checkIn,
            checkOut: dto.checkOut,
            adultCount: dto.adultCount,
            childCount: dto.childCount,
          },
          userId,
        );

    offer = await this.quotes.revalidateForBooking(offer);
    const now = this.clock.now();
    // Pay before either term expires: the offer's own TTL may be shorter than the payment hold.
    const expiresAt = new Date(
      Math.min(offer.expiresAt.getTime(), now.getTime() + this.paymentHoldMinutes * 60_000),
    );

    let created: BookingWithPayments;
    try {
      const booking = await this.bookings.createPending({
        ownerUserId: userId,
        createdByUserId: userId,
        hotelId: hotel.id,
        offerId: offer.id,
        inventorySource: offer.source,
        ...(offer.supplierId ? { supplierId: offer.supplierId } : {}),
        ...(offer.supplierOfferId ? { supplierReference: offer.supplierOfferId } : {}),
        firstName: dto.firstName,
        lastName: dto.lastName,
        email: dto.email,
        ...(dto.phone ? { phone: dto.phone } : {}),
        adultCount: offer.adultCount,
        childCount: offer.childCount,
        checkIn: parseStayDate(offer.checkIn),
        checkOut: parseStayDate(offer.checkOut),
        totalAmountMinor: offer.price.totalMinor,
        currencyCode: offer.price.currency,
        // Both snapshots are JSON-safe and immutable for the life of the booking.
        priceSnapshot: offer.price as unknown as Record<string, unknown>,
        cancellationPolicySnapshot: offer.cancellationPolicy as unknown as Record<string, unknown>,
        expiresAt,
        idempotencyKey,
        ...(dto.specialRequests ? { specialRequests: dto.specialRequests } : {}),
        ...(requestId ? { requestId } : {}),
      });
      created = { booking, payments: [] };
    } catch (error) {
      if (
        error instanceof UniqueViolationError &&
        error.constraint === "bookings_owner_idempotency_unique"
      ) {
        const replay = await this.bookings.findByOwnerAndIdempotencyKey(userId, idempotencyKey);
        if (replay) return this.finishCreation(replay);
      }
      if (
        error instanceof UniqueViolationError &&
        error.constraint === "bookings_offer_id_unique"
      ) {
        // A retry with a new idempotency key still gets the original booking, not a second charge.
        const replay = await this.bookings.findByOfferId(offer.id);
        if (replay && replay.booking.ownerUserId === userId) {
          return this.finishCreation(replay);
        }
        throw new ConflictException("This offer has already been booked");
      }
      throw error;
    }

    return this.finishCreation(created);
  }

  /** Creates the PaymentIntent outside the booking transaction, then returns the fresh aggregate. */
  private async finishCreation(record: BookingWithPayments): Promise<BookingCreationResponse> {
    const intent = await this.payments.createIntentForBooking(record.booking.id);
    const fresh = (await this.bookings.findById(record.booking.id)) ?? record;
    return {
      ...toBookingResponse(fresh),
      clientSecret: intent.clientSecret,
    };
  }

  /** The admin queue is one page at a time; `cursor` is the last booking a caller received. */
  async findAllAdmin(query: ListBookingsQueryDto): Promise<CursorPage<BookingResponse>> {
    const limit = pageSize(query);
    const rows = await this.bookings.searchAllPage(
      {
        ...(query.status ? { status: query.status } : {}),
        ...(query.hotelId ? { hotelId: query.hotelId } : {}),
        ...(query.q ? { query: query.q } : {}),
      },
      { limit, cursor: readTimestampCursor(query.cursor, ADMIN_LIST_SCOPE) },
    );

    return bookingPage(rows, limit, ADMIN_LIST_SCOPE);
  }

  async findOneAdmin(id: string): Promise<BookingDetailResponse> {
    const booking = await this.bookings.findById(id);
    if (!booking) {
      throw new NotFoundException("Booking not found");
    }
    const events = await this.bookings.listEvents(booking.booking.id);
    return toBookingDetailResponse(booking, events);
  }

  /**
   * Records that a human reviewed a booking parked in `needs_review`. The status deliberately
   * stays put: the operator is acknowledging the finding, and only a state-machine action
   * (retry or cancel) may move the booking on.
   */
  async markReviewed(
    id: string,
    dto: ManualBookingActionDto,
    userId: string,
    requestId?: string,
  ): Promise<BookingDetailResponse> {
    const record = await this.bookings.findById(id);
    if (!record) {
      throw new NotFoundException("Booking not found");
    }
    if (record.booking.status !== "needs_review") {
      throw new ConflictException("Only a booking in needs_review can be marked reviewed");
    }

    const event = await this.bookings.recordNote({
      bookingId: id,
      expectedStatus: "needs_review",
      actorUserId: userId,
      reason: dto.reason,
      ...(requestId ? { requestId } : {}),
      metadata: { action: "mark_reviewed", permission: "booking.mark_reviewed" },
    });
    if (!event) {
      throw new ConflictException("Booking changed while it was being reviewed; retry");
    }

    const refreshed = await this.bookings.findById(id);
    if (!refreshed) {
      throw new NotFoundException("Booking not found");
    }
    const events = await this.bookings.listEvents(id);
    return toBookingDetailResponse(refreshed, events);
  }

  async findForHotel(
    hotelId: string,
    userId: string,
    query: HotelBookingListQueryDto,
  ): Promise<CursorPage<BookingResponse>> {
    await this.assertOwnerOrAdmin(hotelId, userId);
    const limit = pageSize(query);
    const rows = await this.bookings.listByHotelPage(hotelId, {
      limit,
      cursor: readTimestampCursor(query.cursor, HOTEL_LIST_SCOPE),
    });
    return bookingPage(rows, limit, HOTEL_LIST_SCOPE);
  }

  async findOne(reference: string, userId: string): Promise<BookingResponse> {
    const booking = isUuid(reference)
      ? await this.bookings.findById(reference)
      : await this.bookings.findByPublicReference(reference);
    if (!booking) {
      throw new NotFoundException("Booking not found");
    }

    this.assertAuthorized(await this.assertCanAccess(booking.booking, userId));
    return toBookingResponse(booking);
  }

  /**
   * The guest's bookings as a flat page, newest first. Clients group by hotel if they want to; the
   * API no longer does it, because grouping a page would either split a hotel across pages or
   * require reading the whole history to fill one.
   */
  async myBookings(
    userId: string,
    query: MyBookingListQueryDto,
  ): Promise<CursorPage<BookingResponse>> {
    const limit = pageSize(query);
    const rows = await this.bookings.listByOwnerPage(userId, {
      limit,
      cursor: readTimestampCursor(query.cursor, MY_LIST_SCOPE),
    });
    return bookingPage(rows, limit, MY_LIST_SCOPE);
  }

  /**
   * Cancels a booking according to its frozen policy.
   *
   * The booking moves through `cancelling` before any provider call: the refund is computed from
   * the snapshot, the amount is refunded through `PaymentsService` (which records the refund
   * payment and ledger rows and calls Stripe with an idempotency key), and only then does the
   * booking become `cancelled`.
   *
   * The writes run in a transaction of their own rather than the idempotency interceptor's request
   * transaction. A failed refund must leave the booking in `needs_review` even though the HTTP
   * request answers with an error and the interceptor rolls its own transaction back.
   */
  async cancel(
    id: string,
    dto: CancelBookingDto,
    userId: string,
    requestId?: string,
    audit?: { permission?: string; source?: string },
  ) {
    const outcome = await this.bookings.inDetachedTransaction(() =>
      this.cancelWithinTransaction(id, dto, userId, requestId, audit),
    );

    if ("refundError" in outcome) {
      throw new BadGatewayException(outcome.refundError);
    }

    // Read after the detached transaction commits: `findById` queries the pooled connection, not
    // the transaction, so doing it inside would return the pre-cancellation row.
    const refreshed = await this.bookings.findById(id);
    if (!refreshed) {
      throw new NotFoundException("Booking not found");
    }

    return {
      booking: toBookingResponse(refreshed),
      refundAmount: outcome.result.refundMinor / 100,
      ...(outcome.result.skipped ? { refundSkipped: outcome.result.skipped } : {}),
    };
  }

  private async cancelWithinTransaction(
    id: string,
    dto: CancelBookingDto,
    userId: string,
    requestId?: string,
    audit?: { permission?: string; source?: string },
  ): Promise<CancellationOutcome> {
    const record = await this.bookings.findById(id);
    if (!record) {
      throw new NotFoundException("Booking not found");
    }

    this.assertAuthorized(await this.assertCanAccess(record.booking, userId));

    // A booking that already reached `cancelling`, or that returned to `needs_review` with a
    // refund attempt on file, resumes instead of starting a second cancellation.
    const hasRefundAttempt = record.payments.some((payment) => payment.originalPaymentId !== null);
    if (
      record.booking.status === "cancelling" ||
      (record.booking.status === "needs_review" && hasRefundAttempt)
    ) {
      return this.resumeCancellation(record, userId, requestId, audit);
    }

    if (!this.mayCancel(record.booking)) {
      throw new BadRequestException(
        "Booking cannot be cancelled (must be upcoming and not already terminal)",
      );
    }

    const cancellationReason =
      typeof dto?.cancellationReason === "string" ? dto.cancellationReason.trim() : "";
    const quote = this.cancellationQuote(record.booking);
    const plan = this.refundPlan(record, quote);

    // Freeze what was quoted on the transition, so a retry days later refunds the same amount.
    await this.transitionBooking(
      id,
      record.booking.status,
      "cancelling",
      userId,
      cancellationReason,
      requestId,
      undefined,
      {
        refund: { ...plan, currency: quote.currency, penaltyMinor: quote.penaltyMinor },
        ...audit,
      },
    );

    return this.settleCancellation(id, userId, cancellationReason, requestId, plan);
  }

  private mayCancel(booking: BookingRow): boolean {
    return CANCELLABLE_STATUSES.has(booking.status) && booking.checkIn.getTime() > Date.now();
  }

  private cancellationQuote(booking: BookingRow): CancellationQuote {
    return quoteCancellation({
      // Rows written before #53 have no snapshot; the managed default is the documented fallback.
      policy:
        readCancellationPolicy(booking.cancellationPolicySnapshot) ??
        DEFAULT_MANAGED_CANCELLATION_POLICY,
      checkIn: booking.checkIn,
      checkOut: booking.checkOut,
      now: new Date(),
      totalMinor: booking.totalAmountMinor,
      currency: booking.currencyCode,
      nightlyRates: nightlyRatesOf(booking.priceSnapshot),
    });
  }

  private refundPlan(record: BookingWithPayments, quote: CancellationQuote): CancellationPlan {
    const charge = record.payments.find((payment) => !payment.originalPaymentId);
    if (charge?.status !== "paid") return { amountMinor: 0 };
    if (charge.provider !== "stripe" || !charge.providerPaymentId) {
      return {
        amountMinor: 0,
        skipped: "Cancelled without Stripe refund (no payment intent on file)",
      };
    }
    if (quote.refundMinor === 0) {
      return { amountMinor: 0, skipped: "Cancellation policy leaves no refundable amount" };
    }
    return { amountMinor: quote.refundMinor };
  }

  /** Refund minor units a concurrent request already settled on this booking. */
  private async settledRefundMinor(bookingId: string): Promise<number> {
    const record = await this.bookings.findById(bookingId);
    if (!record) return 0;
    return record.payments
      .filter((payment) => payment.originalPaymentId !== null && payment.status === "refunded")
      .reduce((total, payment) => total + payment.amountMinor, 0);
  }

  /**
   * Completes a cancellation whose refund another request settled while this one was working. A
   * conflict means the winner finished first, which is the outcome this request wanted anyway.
   */
  private async finishConcurrentCancellation(
    bookingId: string,
    userId: string,
    cancellationReason: string,
    requestId: string | undefined,
    refundMinor: number,
  ): Promise<void> {
    const record = await this.bookings.findById(bookingId);
    if (!record || record.booking.status !== "cancelling") return;
    try {
      await this.transitionBooking(
        bookingId,
        "cancelling",
        "cancelled",
        userId,
        cancellationReason,
        requestId,
      );
      await this.queueCancellationEmail(
        {
          id: bookingId,
          guestEmail: record.booking.guestEmail,
          currencyCode: record.booking.currencyCode,
          cancellationReason: cancellationReason || null,
        },
        refundMinor,
        requestId,
      );
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
    }
  }

  private async settleCancellation(
    id: string,
    userId: string,
    cancellationReason: string,
    requestId: string | undefined,
    plan: CancellationPlan,
  ): Promise<CancellationOutcome> {
    let refundMinor = 0;

    if (plan.amountMinor > 0) {
      try {
        refundMinor = (await this.payments.refundBooking(id, plan.amountMinor)).amountMinor;
      } catch (error) {
        // Two cancellations of the same booking can race for the same refund. The loser must not
        // park a booking the winner is cancelling: re-read and report what actually happened.
        const settled = await this.settledRefundMinor(id);
        if (settled > 0) {
          await this.finishConcurrentCancellation(
            id,
            userId,
            cancellationReason,
            requestId,
            settled,
          );
          return { result: { refundMinor: settled } };
        }
        if (error instanceof ConflictException) throw error;

        const message = error instanceof Error ? error.message : "Stripe refund failed";
        this.logger.error(
          `Refund failed for cancelling booking ${id}`,
          error instanceof Error ? error.stack : undefined,
        );
        // Commits with the detached transaction before the caller turns this into a 502.
        await this.transitionBooking(
          id,
          "cancelling",
          "needs_review",
          userId,
          "Cancellation refund failed",
          requestId,
          { type: "system", name: "payment-refund" },
        );
        return { refundError: message };
      }
    }

    // Only the provider abstraction is used here; managed inventory is a no-op and a supplier
    // adapter releases the reservation. A failure must not mark the booking cancelled.
    const current = await this.bookings.findById(id);
    const inventoryError = current ? await this.cancelInventory(current.booking) : null;
    if (inventoryError) {
      await this.transitionBooking(
        id,
        "cancelling",
        "needs_review",
        userId,
        "Cancellation provider failed",
        requestId,
        { type: "system", name: "inventory" },
      );
      return { refundError: inventoryError };
    }

    await this.transitionBooking(
      id,
      "cancelling",
      "cancelled",
      userId,
      cancellationReason,
      requestId,
    );

    await this.queueCancellationEmail(
      {
        id,
        guestEmail: current?.booking.guestEmail ?? null,
        currencyCode: current?.booking.currencyCode ?? "GBP",
        cancellationReason: cancellationReason || null,
      },
      refundMinor,
      requestId,
    );

    return { result: { refundMinor, ...(plan.skipped ? { skipped: plan.skipped } : {}) } };
  }

  /** Completes a cancellation that died after the `cancelling` transition. */
  private async resumeCancellation(
    record: BookingWithPayments,
    userId: string,
    requestId?: string,
    audit?: { permission?: string; source?: string },
  ): Promise<CancellationOutcome> {
    const { booking, payments } = record;
    const refunds = payments.filter((payment) => payment.originalPaymentId !== null);
    const refundedMinor = refunds
      .filter((payment) => payment.status === "refunded")
      .reduce((total, payment) => total + payment.amountMinor, 0);
    const cancellationReason = booking.cancellationReason ?? "";

    if (refundedMinor > 0) {
      const inventoryError = await this.cancelInventory(booking);
      if (inventoryError) {
        throw new BadGatewayException(inventoryError);
      }
      await this.transitionBooking(
        booking.id,
        booking.status,
        "cancelled",
        userId,
        cancellationReason,
        requestId,
      );
      await this.queueCancellationEmail(
        {
          id: booking.id,
          guestEmail: booking.guestEmail,
          currencyCode: booking.currencyCode,
          cancellationReason: cancellationReason || null,
        },
        refundedMinor,
        requestId,
      );
      return { result: { refundMinor: refundedMinor } };
    }

    // A pending refund means Stripe may already hold the money; only an operator can resolve it.
    if (refunds.some((payment) => payment.status === "pending")) {
      throw new ConflictException(
        "Cancellation is already in progress; retry once the refund settles",
      );
    }

    const plan =
      (await this.bookings.cancellationIntent(booking.id)) ??
      this.refundPlan(record, this.cancellationQuote(booking));

    if (booking.status !== "cancelling") {
      await this.transitionBooking(
        booking.id,
        booking.status,
        "cancelling",
        userId,
        cancellationReason,
        requestId,
        undefined,
        { refund: plan, ...audit },
      );
    }

    return this.settleCancellation(booking.id, userId, cancellationReason, requestId, plan);
  }

  /**
   * Queues the cancellation email inside the detached cancellation transaction, after the refund
   * and the terminal transition succeeded. A booking that never reached `cancelled` never sends it,
   * and a rollback removes the email with the rest of the cancellation.
   */
  private async queueCancellationEmail(
    booking: {
      id: string;
      guestEmail: string | null;
      currencyCode: string;
      cancellationReason: string | null;
    },
    refundMinor: number,
    requestId?: string,
  ): Promise<void> {
    const executor = currentRequestTransaction();
    if (!executor) {
      this.logger.error(
        `Cancellation email for booking ${booking.id} was not queued: no transaction context`,
      );
      return;
    }
    await this.notifications.queueBookingCancelled({
      executor,
      booking,
      refundMinor,
      ...(requestId ? { requestId } : {}),
    });
  }

  /** Returns an error message instead of throwing so callers can park the booking first. */
  private async cancelInventory(booking: BookingRow): Promise<string | null> {
    try {
      await this.offers.cancelBooking({
        bookingId: booking.id,
        offerId: booking.offerId,
        source: booking.inventorySource,
        supplierId: booking.supplierId,
        supplierReference: booking.supplierReference,
      });
      return null;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "The inventory provider could not cancel";
      this.logger.error(
        `Inventory cancellation failed for booking ${booking.id}`,
        error instanceof Error ? error.stack : undefined,
      );
      return message;
    }
  }

  private async transitionBooking(
    id: string,
    from: BookingStatus,
    to: BookingStatus,
    userId: string,
    reason: string,
    requestId?: string,
    actor: { type: "user"; userId: string } | { type: "system"; name: string } = {
      type: "user",
      userId,
    },
    metadata?: Record<string, unknown>,
  ): Promise<BookingRow> {
    try {
      return await this.bookings.transition({
        bookingId: id,
        from,
        to,
        actor,
        ...(reason ? { reason } : {}),
        ...(requestId ? { requestId } : {}),
        ...(metadata ? { metadata } : {}),
      });
    } catch (error) {
      if (error instanceof BookingTransitionConflictError) {
        throw new ConflictException("Booking changed while it was being cancelled; retry");
      }
      throw error;
    }
  }
}

/** Offer dates are calendar dates; store them at UTC midnight like the booking date columns. */
const parseStayDate = (value: string): Date => new Date(`${value}T00:00:00.000Z`);

/** Nightly rates from a stored price snapshot, ignoring malformed entries. */
function nightlyRatesOf(snapshot: unknown): PriceSnapshotNight[] {
  if (typeof snapshot !== "object" || snapshot === null) return [];
  const rates = (snapshot as Record<string, unknown>).nightlyRates;
  if (!Array.isArray(rates)) return [];

  return rates.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return [];
    const { date, amountMinor } = entry as { date?: unknown; amountMinor?: unknown };
    return typeof date === "string" &&
      typeof amountMinor === "number" &&
      Number.isSafeInteger(amountMinor)
      ? [{ date, amountMinor }]
      : [];
  });
}
