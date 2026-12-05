// JSON responses for /api/*. Worker responses do not get public/_headers applied
// (https://developers.cloudflare.com/workers/static-assets/headers/), so the same headers are set here.
// No CORS headers on purpose: the API is same-origin only.

// Prompt 10: the same security headers as public/_headers, plus a deny-all CSP (JSON is never rendered as a page).
export const BASE_HEADERS = {
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Cache-Control": "no-store",
};

export function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...BASE_HEADERS, ...extraHeaders },
  });
}

/** Error body: { ok: false, error: <code>, message?, ...extra }. */
export const fail = (status, error, message, extra = {}, headers = {}) =>
  json({ ok: false, error, ...(message ? { message } : {}), ...extra }, status, headers);

export const methodNotAllowed = (allowed) =>
  json({ ok: false, error: "method_not_allowed", allowed }, 405, { Allow: allowed.join(", ") });

export const notFound = () => json({ ok: false, error: "not_found" }, 404);

/** Add the noindex header to a response that came from the static assets binding. */
export function withNoIndex(res) {
  const out = new Response(res.body, res);
  out.headers.set("X-Robots-Tag", BASE_HEADERS["X-Robots-Tag"]);
  return out;
}

/**
 * Same-origin check. Browsers send Origin on POST; it must match this Worker's origin. Requests with no Origin
 * (curl, server-to-server) are allowed through to the other checks (Turnstile still applies). Sec-Fetch-Site
 * "cross-site" is refused as well.
 */
export function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return false;
  return request.headers.get("Sec-Fetch-Site") !== "cross-site";
}

/**
 * Read a request body up to `max` bytes. Returns the text, or { tooLarge: true } as soon as the cap is passed
 * (a Content-Length over the cap is refused before reading).
 */
export async function readCapped(request, max) {
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > max) return { tooLarge: true };
  if (!request.body) return { text: "" };
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return { tooLarge: true }; }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  try { return { text: new TextDecoder("utf-8", { fatal: true }).decode(all) }; }
  catch { return { text: null }; }
}
