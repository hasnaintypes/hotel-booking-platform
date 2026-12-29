import { z } from "zod";
import { isoDateSchema, uuidSchema } from "./primitives";

/**
 * Query-string coercion for request schemas.
 *
 * Everything arrives as text (or as an array of text), and clients omit unset filters by sending
 * an empty value rather than dropping the key. These helpers encode that one convention instead of
 * repeating it per field:
 *
 * - `""`, `null` and `undefined` mean "not provided";
 * - repeated keys (`?types=A&types=B`) and a single key (`?types=A`) mean the same thing;
 * - non-scalar values are ignored, so `?destination[$ne]=x` cannot reach a repository;
 * - numbers are parsed only after the empty-value rule applies, so `?page=` is absent rather than 0.
 */
const absent = (value: unknown): unknown => (value === "" || value === null ? undefined : value);

const scalar = (value: unknown): string | number | undefined =>
  typeof value === "string" || typeof value === "number" ? value : undefined;

const toNumber = (value: unknown): unknown => {
  const single = scalar(absent(value));
  if (single === undefined) return undefined;
  return typeof single === "number" ? single : single.trim() === "" ? undefined : Number(single);
};

const toList = (value: unknown): unknown[] | undefined => {
  const present = absent(value);
  if (present === undefined) return undefined;
  return Array.isArray(present) ? present : [present];
};

export const optionalQueryString = (maxLength: number) =>
  z.preprocess((value) => scalar(absent(value)), z.string().max(maxLength).optional());

export const optionalQueryInt = (min: number, max: number) =>
  z.preprocess(toNumber, z.number().int().min(min).max(max).optional());

/** A required whole-number query parameter, coerced from text with the same empty rules. */
export const requiredQueryInt = (min: number, max: number) =>
  z.preprocess(toNumber, z.number().int().min(min).max(max));

/**
 * A required calendar date query parameter. Clients may send `YYYY-MM-DD` or an ISO 8601 instant
 * with an offset; instants are normalised to their UTC calendar date so every provider sees the
 * same stay date.
 */
export const requiredQueryDateOnly = z.preprocess((value) => {
  const single = scalar(absent(value));
  if (single === undefined) return undefined;
  const text = typeof single === "number" ? String(single) : single.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? text : parsed.toISOString().slice(0, 10);
}, isoDateSchema);

/** An optional three-letter currency code, normalised to upper case. */
export const optionalQueryCurrency = () =>
  z.preprocess(
    (value) => {
      const single = scalar(absent(value));
      return typeof single === "string" ? single.trim().toUpperCase() : single;
    },
    z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
  );

export const optionalQueryIntList = (maxItems: number, min: number, max: number) =>
  z.preprocess(
    (value) => toList(value)?.map((item) => (typeof item === "string" ? Number(item) : item)),
    z.array(z.number().int().min(min).max(max)).max(maxItems).optional(),
  );

export const optionalQueryStringList = (maxItems: number, maxLength: number) =>
  z.preprocess(
    (value) => toList(value)?.filter((item) => typeof item === "string"),
    z.array(z.string().max(maxLength)).max(maxItems).optional(),
  );

/** A closed set of query values, e.g. a sort option. Empty means "not provided". */
export const optionalQueryEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess((value) => scalar(absent(value)), z.enum(values).optional());

/** A uuid-valued filter (for example `?hotelId=`); empty means "not provided". */
export const optionalQueryUuid = () =>
  z.preprocess((value) => scalar(absent(value)), uuidSchema.optional());

/** An ISO 8601 timestamp filter; empty means "not provided". */
export const optionalQueryDateTime = () =>
  z.preprocess((value) => scalar(absent(value)), z.iso.datetime({ offset: true }).optional());
