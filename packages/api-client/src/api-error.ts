import { isAxiosError } from "axios";

const DEFAULT_MESSAGE = "Something went wrong. Please try again.";
const OFFLINE_MESSAGE = "We couldn't reach the server. Check your connection and try again.";

type ProblemBody = {
  errors?: Array<{ message?: unknown }>;
  code?: unknown;
  detail?: unknown;
  message?: unknown;
};

/**
 * Stable, human messages keyed by the API problem code (ADR-024). The UI shows these instead of
 * raw server summaries so wording stays consistent and never leaks implementation details.
 */
const CODE_MESSAGES: Record<string, string> = {
  BAD_REQUEST: "That request couldn't be processed. Check the details and try again.",
  INVALID_JSON: "That request couldn't be read. Try again.",
  INVALID_ID: "That link or identifier isn't valid.",
  VALIDATION_FAILED: "Please check the highlighted fields and try again.",
  UNAUTHENTICATED: "Please sign in again to continue.",
  PAYMENT_DECLINED: "Your payment was declined. Try another payment method.",
  FORBIDDEN: "You don't have permission to do that.",
  CORS_ORIGIN_NOT_ALLOWED: "That request came from an unexpected site.",
  NOT_FOUND: "We couldn't find what you were looking for.",
  METHOD_NOT_ALLOWED: "That action isn't supported here.",
  CONFLICT: "That change conflicts with the latest version. Refresh and try again.",
  PRECONDITION_FAILED: "This changed since you loaded it. Refresh and try again.",
  PAYLOAD_TOO_LARGE: "That file is too large.",
  UNSUPPORTED_MEDIA_TYPE: "That file type isn't supported.",
  UNPROCESSABLE: "That change couldn't be completed. Check the details and try again.",
  TOO_MANY_REQUESTS: "Too many requests. Wait a moment and try again.",
  UPSTREAM_ERROR: "A connected service had a problem. Try again shortly.",
  SERVICE_UNAVAILABLE: "The service is temporarily unavailable. Try again shortly.",
  INTERNAL_ERROR: "Something went wrong on our side. Try again shortly.",
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

/** The HTTP status of a failed API call, or `undefined` when there is no response. */
export function getErrorStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } })?.response?.status;
}

/** The machine-readable problem code of a failed API call, when the API supplied one. */
export function getErrorCode(error: unknown): string | undefined {
  if (!isAxiosError(error)) return undefined;
  const body = error.response?.data as ProblemBody | undefined;
  return isText(body?.code) ? body.code : undefined;
}

/**
 * The most helpful text for a failed API call: field-level validation messages first, then the
 * stable message for the API's problem code, then a server detail for non-standard responses, and
 * finally a neutral fallback. Axios' own message is never shown to a person.
 */
export function apiErrorMessage(error: unknown, fallback = DEFAULT_MESSAGE): string {
  if (!isAxiosError(error)) return fallback;
  if (!error.response) return OFFLINE_MESSAGE;

  const body = error.response.data as ProblemBody | undefined;

  const fieldMessages = Array.isArray(body?.errors)
    ? body.errors.map((entry) => entry?.message).filter(isText)
    : [];
  if (fieldMessages.length > 0) return fieldMessages.join(" ");

  if (isText(body?.code) && CODE_MESSAGES[body.code]) {
    return CODE_MESSAGES[body.code];
  }
  if (isText(body?.detail)) return body.detail;
  if (isText(body?.message)) return body.message;
  return fallback;
}
