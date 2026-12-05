// The only logging the Worker does: one JSON line per request or job. Allowed fields: event, HTTP status, an error
// code, the work order reference, a Cloudflare error code, timing and job counts. Never the body, names, phones, emails, vehicles, notes,
// IP addresses, IP hashes or tokens. Values that are not short plain codes are dropped.
// cf: Cloudflare siteverify error code when Turnstile fails on our side (for example "invalid-input-secret").
const ALLOWED = new Set(["ref", "status", "code", "cf", "ms", "notify", "deleted", "rateEventsDeleted"]);

/**
 * @param {string} event
 * @param {Record<string, string | number | undefined>} fields
 * @param {{ warn?: boolean }} [opts]
 */
export function logEvent(event, fields = {}, { warn = false } = {}) {
  const safe = { evt: event };
  for (const [k, v] of Object.entries(fields)) {
    if (ALLOWED.has(k) && v !== undefined && (typeof v === "number" || /^[A-Za-z0-9_.:-]{1,40}$/.test(String(v)))) safe[k] = v;
  }
  (warn ? console.error : console.log)(JSON.stringify(safe));
}
