/**
 * Redact supplier URLs before they reach logs, metrics or errors. Query strings can carry API
 * keys or guest details and URL userinfo is always a credential, so both are removed; paths are
 * retained for diagnostics because adapters must not put credentials in path segments.
 */
export function redactSupplierUrl(input: string | URL): string {
  try {
    const url = new URL(typeof input === "string" ? input : input.toString());
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return "[invalid-url]";
  }
}
