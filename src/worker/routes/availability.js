// GET /api/availability?from=YYYY-MM-DD
// The open days in the 14 calendar days from `from` (default: today in America/Chicago) that are inside today's
// booking window, each with the six slots and which are taken (demo pattern, live requests, slots already started
// today). `from` before today is treated as today. Cache-Control: no-store (set on every API response).
//
// 200 { ok: true, mode, timeZone, today, from, to, slots: [{ value, label }],
//       days: [{ date, weekday, label, full, taken: ["09:00", ...], slots: [{ value, label, taken }] }] }
// 400 { ok: false, error: "invalid_from", message }
import { appointment as APPT, timeZone } from "../../../site.config.js";
import { isIsoDate, shopNow } from "../../lib/schedule.js";
import { availability } from "../lib/schedule-store.js";
import { json, fail } from "../lib/respond.js";
import { logEvent } from "../lib/log.js";
import { modeOf } from "../lib/mode.js";

/** @param {Request} request @param {object} env */
export async function handleAvailability(request, env) {
  const started = Date.now();
  const done = (res, code) => { logEvent("availability", { status: res.status, code, ms: Date.now() - started }); return res; };
  try {
    const raw = new URL(request.url).searchParams.get("from");
    if (raw !== null && raw !== "" && !isIsoDate(raw)) {
      return done(fail(400, "invalid_from", "Use from=YYYY-MM-DD."), "invalid_from");
    }
    const now = Date.now();
    const mode = modeOf(env);
    const { today } = shopNow(now);
    const days = await availability(env, { from: raw || null, mode, now });
    const body = {
      ok: true, mode, timeZone, today,
      from: days[0]?.date ?? null, to: days[days.length - 1]?.date ?? null,
      slots: APPT.slots,
      days,
    };
    return done(request.method === "HEAD" ? new Response(null, json(body)) : json(body), "ok");
  } catch {
    return done(fail(500, "server_error"), "unexpected");
  }
}
