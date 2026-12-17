import { z } from "zod";

/** An unguessable primary identifier. */
export const uuidSchema = z.uuid();

/**
 * The correlation id an HTTP request receives in `X-Request-Id`. It is bounded and restricted to
 * characters that are safe in a log line and a header, so a value from a gateway or client can be
 * reused without allowing log injection. The API accepts exactly this shape.
 */
export const requestIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{8,128}$/, "must be 8-128 characters of letters, digits, . _ : -");

/** Dates cross the wire as ISO 8601 strings; the API never sends Date objects. */
export const isoDateTimeSchema = z.iso.datetime();

/** Calendar dates (`YYYY-MM-DD`) for stay dates, report buckets and forecast weeks. */
export const isoDateSchema = z.iso.date();

/**
 * Request-side timestamps also accept an explicit offset, which the previous ISO 8601 rule
 * allowed. Stored and returned timestamps are always UTC.
 */
export const isoDateTimeInputSchema = z.iso.datetime({ offset: true });
