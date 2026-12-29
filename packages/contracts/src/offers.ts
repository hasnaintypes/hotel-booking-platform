import { z } from "zod";
import { cursorPageQuerySchema, pageInfoSchema } from "./pagination";
import { isoDateSchema, isoDateTimeInputSchema, isoDateTimeSchema, uuidSchema } from "./primitives";
import {
  optionalQueryCurrency,
  optionalQueryEnum,
  optionalQueryInt,
  optionalQueryString,
  optionalQueryUuid,
  requiredQueryDateOnly,
} from "./query";

/**
 * `POST /api/v1/offers`: a quote request. The stay is described only; prices and policies always
 * come from a provider, never from the client.
 */
export const createOfferRequestSchema = z.object({
  hotelId: uuidSchema,
  adultCount: z.number().int().min(1).max(50),
  childCount: z.number().int().min(0).max(50),
  checkIn: isoDateTimeInputSchema,
  checkOut: isoDateTimeInputSchema,
});

export type CreateOfferRequest = z.infer<typeof createOfferRequestSchema>;

export const BOARD_BASIS_VALUES = [
  "room_only",
  "breakfast",
  "half_board",
  "full_board",
  "all_inclusive",
] as const;

export const boardBasisSchema = z.enum(BOARD_BASIS_VALUES);

/** Where an offer's inventory came from; mirrors the database `inventory_source` enum. */
export const OFFER_SOURCE_VALUES = ["managed", "supplier"] as const;
export const offerSourceSchema = z.enum(OFFER_SOURCE_VALUES);

/** Sort orders accepted by `GET /api/v1/offers`. */
export const OFFER_SEARCH_SORT_OPTIONS = ["priceAsc", "priceDesc"] as const;
export const offerSearchSortSchema = z.enum(OFFER_SEARCH_SORT_OPTIONS);
export type OfferSearchSortOption = (typeof OFFER_SEARCH_SORT_OPTIONS)[number];

/** Per-supplier fan-out outcome. `partial` is true when any supplier timed out or errored. */
export const OFFER_SUPPLIER_STATUS_VALUES = ["ok", "empty", "timeout", "error"] as const;
export const offerSupplierStatusValueSchema = z.enum(OFFER_SUPPLIER_STATUS_VALUES);
export type OfferSupplierStatusValue = (typeof OFFER_SUPPLIER_STATUS_VALUES)[number];

/**
 * `GET /api/v1/offers` — dated, bookable search across own inventory and eligible suppliers.
 *
 * Stay dates are required calendar dates; ISO instants are accepted and normalised to UTC dates.
 * Prices are filterable and sortable in whole currency units (`maxPrice`/`minPrice`), matching the
 * hotel search contract. `limit` and `cursor` come from the shared cursor-page schema.
 */
export const offerSearchQuerySchema = cursorPageQuerySchema.extend({
  hotelId: optionalQueryUuid(),
  destination: optionalQueryString(100),
  checkIn: requiredQueryDateOnly,
  checkOut: requiredQueryDateOnly,
  adultCount: optionalQueryInt(1, 50),
  childCount: optionalQueryInt(0, 50),
  currency: optionalQueryCurrency(),
  boardBasis: optionalQueryEnum(BOARD_BASIS_VALUES),
  source: optionalQueryEnum(OFFER_SOURCE_VALUES),
  minPrice: optionalQueryInt(0, 1_000_000),
  maxPrice: optionalQueryInt(0, 1_000_000),
  sortOption: optionalQueryEnum(OFFER_SEARCH_SORT_OPTIONS),
});

export type OfferSearchQuery = z.infer<typeof offerSearchQuerySchema>;

/**
 * The cancellation penalty frozen with an offer. Declared here rather than imported from
 * `@hotel-booking/pricing` because this package depends only on Zod; the API asserts the two types
 * stay compatible at compile time.
 */
export type CancellationPenalty =
  { type: "percent"; percent: number } | { type: "nights"; nights: number } | { type: "full" };

export type CancellationPolicy = {
  version: 1;
  source: "managed" | "supplier";
  freeCancelHoursBeforeArrival: number | null;
  penalty: CancellationPenalty;
  rawText?: string;
};

export const cancellationPenaltySchema: z.ZodType<CancellationPenalty> = z.union([
  z.object({ type: z.literal("percent"), percent: z.number() }),
  z.object({ type: z.literal("nights"), nights: z.number() }),
  z.object({ type: z.literal("full") }),
]);

export const cancellationPolicySchema = z.object({
  version: z.literal(1),
  source: z.enum(["managed", "supplier"]),
  freeCancelHoursBeforeArrival: z.number().nullable(),
  penalty: cancellationPenaltySchema,
  rawText: z.string().optional(),
});

export const offerRateOptionSchema = z.object({
  id: z.string(),
  boardBasis: boardBasisSchema,
  totalMinor: z.number().int(),
  totalCost: z.number(),
  currency: z.string(),
});

/** `POST /api/v1/offers`; a frozen provider quote. */
export const offerSchema = z.object({
  id: uuidSchema,
  source: z.enum(["managed", "supplier"]),
  hotelId: uuidSchema,
  checkIn: isoDateSchema,
  checkOut: isoDateSchema,
  adultCount: z.number().int(),
  childCount: z.number().int(),
  totalMinor: z.number().int(),
  totalCost: z.number(),
  currency: z.string(),
  cancellationPolicy: cancellationPolicySchema,
  rateOptions: z.array(offerRateOptionSchema),
  expiresAt: isoDateTimeSchema,
});

/** The public hotel summary attached to a search result; owner/internal fields are never included. */
export const offerHotelSummarySchema = z.object({
  id: uuidSchema,
  name: z.string(),
  city: z.string(),
  country: z.string(),
  starRating: z.number().int(),
  imageUrl: z.string().nullable(),
});

/** Public supplier identity for display; credentials and rate keys are never part of it. */
export const offerSupplierInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
});

/** One dated search result: a frozen, persisted offer plus display-only hotel/supplier context. */
export const offerSearchItemSchema = offerSchema.extend({
  source: offerSourceSchema,
  hotel: offerHotelSummarySchema,
  supplier: offerSupplierInfoSchema.nullable(),
  boardBasis: boardBasisSchema,
});

export const offerSupplierStatusSchema = z.object({
  supplierId: z.string(),
  supplierName: z.string(),
  status: offerSupplierStatusValueSchema,
  latencyMs: z.number().int().nonnegative(),
  offerCount: z.number().int().nonnegative(),
});

/**
 * `GET /api/v1/offers` response. `data` and `pageInfo` paginate the assembled result set;
 * `partial`, `suppliers` and `cached` describe how that set was produced.
 */
export const offerSearchResponseSchema = z.object({
  data: z.array(offerSearchItemSchema),
  pageInfo: pageInfoSchema,
  partial: z.boolean(),
  suppliers: z.array(offerSupplierStatusSchema),
  cached: z.boolean(),
  generatedAt: isoDateTimeSchema,
});

export type Offer = z.infer<typeof offerSchema>;
export type OfferRateOption = z.infer<typeof offerRateOptionSchema>;
export type OfferHotelSummary = z.infer<typeof offerHotelSummarySchema>;
export type OfferSupplierInfo = z.infer<typeof offerSupplierInfoSchema>;
export type OfferSearchItem = z.infer<typeof offerSearchItemSchema>;
export type OfferSupplierStatus = z.infer<typeof offerSupplierStatusSchema>;
export type OfferSearchResponse = z.infer<typeof offerSearchResponseSchema>;
