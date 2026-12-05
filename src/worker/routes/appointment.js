// POST /api/appointment: an appointment REQUEST (not live scheduling; the shop confirms by phone or text).
// Order: visitor key -> all-POST cap (60 per 10 min, every POST) -> same origin -> JSON content type -> body cap (4 KB)
//        -> parse -> honeypot -> validate (src/lib/appointment-rules.js, shared with the form; failures are NOT counted)
//        -> counted limit (5 per 10 min, 20 per day) -> Turnstile -> slot check -> D1 insert -> owner notification
//        (after the response). Prompt 09: invalid requests no longer use up the visitor's 5 attempts.
// Logs: status, an error code, the reference and timing only (lib/log.js). Never personal data or the IP.
//
// Request JSON: { service, day, time, name, phone, email?, vehicle, note?, consent: true, turnstileToken, website: "" }
// Responses (messages are the Figma copy; see README "Appointment API"):
//   201 { ok: true, reference, summary, confirmByText, mode }
//   400 { ok: false, error: "invalid", message, errors: { field: message } }   every failing field at once
//   400 { ok: false, error: "bad_json" }            body is not a JSON object / not UTF-8
//   403 { ok: false, error: "spam_check_failed", message }   missing or failing Turnstile token
//   403 { ok: false, error: "forbidden_origin" }    cross-origin browser request
//   409 { ok: false, error: "slot_unavailable", message, availability: <that day, fresh> }
//   413 { ok: false, error: "too_large" }           body over 4 KB
//   415 { ok: false, error: "unsupported_media_type" }   Content-Type is not application/json
//   429 { ok: false, error: "rate_limited", message } + Retry-After (seconds)
//   500 { ok: false, error: "server_error", message }    message offers the phone number
import { appointment as APPT } from "../../../site.config.js";
import { MESSAGES, rateLimitedIn, validateAppointment, errorSummary, requestSummary, fullDayMessage } from "../../lib/appointment-rules.js";
import { availability, demoTaken, saveRequest, makeReference } from "../lib/schedule-store.js";
import { slotStarted } from "../../lib/schedule.js";
import { visitorKey, takeAnyPost, takeToken } from "../lib/rate-limit.js";
import { verifyTurnstile } from "../lib/turnstile.js";
import { notificationHook } from "../lib/notify.js";
import { json, fail, sameOrigin, readCapped } from "../lib/respond.js";
import { logEvent } from "../lib/log.js";
import { modeOf } from "../lib/mode.js";

const serverError = () => fail(500, "server_error", MESSAGES.serverError);

/** 409 body: the message for that day (full day or a just-taken time) plus that day's fresh availability. */
async function slotUnavailable(env, data, mode, now) {
  const days = await availability(env, { mode, now });
  const i = days.findIndex((d) => d.date === data.day);
  const day = days[i] ?? null;
  let message = MESSAGES.slotTaken(data.time, data.day);
  if (day?.full) {
    const before = days.slice(0, Math.max(i, 0)).reverse().find((d) => !d.full)?.date ?? null;
    const after = days.slice(i + 1).find((d) => !d.full)?.date ?? null;
    message = fullDayMessage(data.day, { before, after });
  }
  return fail(409, "slot_unavailable", message, { availability: day });
}

/** @param {Request} request @param {object} env @param {ExecutionContext} ctx */
export async function handleAppointment(request, env, ctx) {
  const started = Date.now();
  const done = (res, code, extra = {}) => { logEvent("appointment", { status: res.status, code, ms: Date.now() - started, ...extra }); return res; };
  const mode = modeOf(env);
  const limited = (limit, code) => done(fail(429, "rate_limited", rateLimitedIn(limit.retryAfterSeconds), {},
    { "Retry-After": String(limit.retryAfterSeconds) }), code);
  try {
    const now = Date.now();
    const key = await visitorKey(request, env, now);
    if (!key) return done(serverError(), "no_salt");          // fail closed: never count or store raw IPs
    const any = await takeAnyPost(env, key, now);
    if (!any.allowed) return limited(any, "rate_limited_any");

    if (!sameOrigin(request)) return done(fail(403, "forbidden_origin"), "origin");
    const type = (request.headers.get("Content-Type") ?? "").toLowerCase().split(";")[0].trim();
    if (type !== "application/json") return done(fail(415, "unsupported_media_type"), "content_type");

    const { text, tooLarge } = await readCapped(request, APPT.maxBodyBytes);
    if (tooLarge) return done(fail(413, "too_large"), "too_large");
    let input;
    try { input = text === null ? null : JSON.parse(text); } catch { input = null; }
    if (!input || typeof input !== "object" || Array.isArray(input)) return done(fail(400, "bad_json"), "bad_json");

    // Honeypot: answer exactly like a success, save nothing, call nothing. Counted like a real request.
    const website = input.website;
    if (website !== undefined && website !== null && website !== "") {
      const counted = await takeToken(env, key, now);
      if (!counted.allowed) return limited(counted, "rate_limited");
      const v = validateAppointment(input, now);
      const summary = v.ok ? requestSummary(v.data) : null;
      return done(json({ ok: true, reference: makeReference(), summary, confirmByText: MESSAGES.received, mode }, 201), "honeypot");
    }

    // Validation first: a request that fails it is answered without counting it (only the all-POST cap above saw it)
    // and without spending the visitor's Turnstile token, so they can fix the fields and send again.
    const result = validateAppointment(input, now);
    if (!result.ok) {
      return done(fail(400, "invalid", errorSummary(result.errors), { errors: result.errors }), "invalid");
    }
    const data = result.data;

    // Counted from here on: this request reaches the Turnstile check and possibly the save.
    const counted = await takeToken(env, key, now);
    if (!counted.allowed) return limited(counted, "rate_limited");

    const turnstile = await verifyTurnstile(input.turnstileToken, env);
    if (!turnstile.ok && turnstile.visitor) return done(fail(403, "spam_check_failed", MESSAGES.spamCheckFailed), "turnstile", { cf: turnstile.cf });
    if (!turnstile.ok) return done(serverError(), `turnstile_${turnstile.reason}`, { cf: turnstile.cf });

    // Demo-taken or already started: refuse before touching storage. Held by another request: the insert decides.
    const demoBlocked = mode === "demo" && demoTaken(data.day).includes(data.time);
    if (demoBlocked || slotStarted(data.day, data.time, now)) return done(await slotUnavailable(env, data, mode, now), "slot_unavailable");

    const saved = await saveRequest(env, data, { mode, now });
    if (!saved.saved) return done(await slotUnavailable(env, data, mode, now), "slot_held");

    // Owner notification to the NorthStar test inbox (lib/notify.js): sent after the response via ctx.waitUntil.
    const notify = await notificationHook(env, saved, mode, data, ctx);
    return done(json({ ok: true, reference: saved.reference, summary: requestSummary(data), confirmByText: MESSAGES.received, mode }, 201),
      "saved", { ref: saved.reference, notify });
  } catch {
    return done(serverError(), "unexpected");
  }
}
