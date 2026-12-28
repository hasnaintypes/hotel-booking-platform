import { z } from "zod";
import { offerSchema } from "./offers";
import { isoDateTimeSchema, uuidSchema } from "./primitives";

/**
 * `POST /api/v1/quotes`: revalidates a persisted offer before booking. The client sends only the
 * offer id (and explicit acceptance of a previously surfaced price change); prices, rate keys and
 * policies always come from the server.
 */
export const createQuoteRequestSchema = z.object({
  offerId: uuidSchema,
  acceptPriceChange: z.boolean().optional(),
});

export type CreateQuoteRequest = z.infer<typeof createQuoteRequestSchema>;

/** Public quote lifecycle state. Sold-out quotes answer 409 rather than returning a body. */
export const QUOTE_STATUS_VALUES = ["active", "price_changed"] as const;
export const quoteStatusSchema = z.enum(QUOTE_STATUS_VALUES);
export type QuoteStatusValue = (typeof QUOTE_STATUS_VALUES)[number];

/**
 * `POST /api/v1/quotes` response. `offer` is always the original frozen quote; when a supplier
 * price change is detected `status` is `price_changed`, `requiresAcceptance` is true and
 * `proposedOffer` carries the new terms for the guest to review.
 */
export const quoteResponseSchema = z.object({
  id: uuidSchema,
  status: quoteStatusSchema,
  requiresAcceptance: z.boolean(),
  offer: offerSchema,
  proposedOffer: offerSchema.nullable(),
  checkedAt: isoDateTimeSchema,
});

export type QuoteResponse = z.infer<typeof quoteResponseSchema>;
