// Turnstile: the server-side check of the spam-check token sent with the appointment request.
// Docs checked 2026-11-29 (not from memory):
//   https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
//   https://developers.cloudflare.com/turnstile/troubleshooting/testing/
// - POST https://challenges.cloudflare.com/turnstile/v0/siteverify with secret + response (form encoded).
// - Tokens are at most 2048 characters, valid 300 seconds, single use ("timeout-or-duplicate" on reuse).
// - The secret is env.TURNSTILE_SECRET_KEY: `npx wrangler secret put TURNSTILE_SECRET_KEY` (locally .dev.vars,
//   git-ignored). Never in a file in this repo. Local tests use Cloudflare's published test secret in a throwaway env
//   file outside the repo, with the documented dummy token.
// - The visitor's IP is not sent (remoteip is optional and left out on purpose).
const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TOKEN_MAX = 2048;
const TOKEN_BAD_CHAR = /[\s\u0000-\u001f\u007f-\u009f]/;
const TIMEOUT_MS = 5000;
/** Codes that mean our side or Cloudflare failed, not the visitor: answered as a server error (500), not 403. */
const OUR_FAULT = new Set(["missing-input-secret", "invalid-input-secret", "internal-error", "bad-request"]);

/**
 * @param {unknown} token
 * @param {object} env
 * @returns {Promise<{ ok: true } | { ok: false, visitor: boolean, reason: string, cf?: string }>}
 *   visitor true: missing, malformed or rejected token (403). visitor false: not configured or siteverify down (500).
 */
export async function verifyTurnstile(token, env) {
  if (typeof token !== "string" || token === "") return { ok: false, visitor: true, reason: "missing" };
  if (token.length > TOKEN_MAX || TOKEN_BAD_CHAR.test(token)) return { ok: false, visitor: true, reason: "malformed" };
  if (!env.TURNSTILE_SECRET_KEY) return { ok: false, visitor: false, reason: "not_configured" };
  let res, data;
  try {
    res = await fetch(VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    data = await res.json();
  } catch {
    return { ok: false, visitor: false, reason: "unreachable" };
  }
  if (data?.success === true) return { ok: true };
  const codes = Array.isArray(data?.["error-codes"]) ? data["error-codes"] : [];
  if (!res.ok || typeof data?.success !== "boolean" || codes.some((c) => OUR_FAULT.has(c))) {
    // cf: Cloudflare's first error code (a fixed short code such as "invalid-input-secret"), logged for diagnosis.
    return { ok: false, visitor: false, reason: "verify_error", cf: codes[0] ?? `http_${res.status}` };
  }
  // cf: Cloudflare's first error code (for example "invalid-input-response" or "timeout-or-duplicate"), logged.
  return { ok: false, visitor: true, reason: "failed", cf: codes[0] ?? "no_code" };
}
