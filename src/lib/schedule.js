// Calendar helpers for the appointment request, in the shop's time zone (America/Chicago).
// Shared by the Worker (src/worker/) and, from Prompt 07, the form in the browser, so both agree on "today", the
// 14-day booking window and which slots have already started. Pure functions, no dependencies.
// Imports only the named exports it needs, so a browser bundle never carries the rest of site.config.js.
import { hours as HOURS, timeZone as TIME_ZONE, appointment as APPT } from "../../site.config.js";

const DAY_MS = 86400000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Open weekdays (0 = Sunday ... 6 = Saturday) from the hours. */
export const OPEN_DAYS = HOURS.filter((h) => h.open).map((h) => h.day);

/** "YYYY-MM-DD" -> ms at UTC midnight, or NaN if it is not a real calendar date (2026-02-30 is NaN). */
export function isoToUtcMs(iso) {
  const m = typeof iso === "string" ? ISO_DATE.exec(iso) : null;
  if (!m) return NaN;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(ms).toISOString().slice(0, 10) === iso ? ms : NaN;
}

export const isIsoDate = (v) => !Number.isNaN(isoToUtcMs(v));

/** Add whole calendar days to an ISO date. */
export const addDays = (iso, n) => new Date(isoToUtcMs(iso) + n * DAY_MS).toISOString().slice(0, 10);

/** 0 = Sunday ... 6 = Saturday for an ISO date. */
export const weekdayOf = (iso) => new Date(isoToUtcMs(iso)).getUTCDay();

/** Days since 1970-01-01 for an ISO date (used by the demo availability pattern). */
export const dayNumber = (iso) => Math.round(isoToUtcMs(iso) / DAY_MS);

/** Wall-clock date ("YYYY-MM-DD") and minutes since midnight in the shop's zone. */
export function shopNow(now = Date.now(), timeZone = TIME_ZONE) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(now));
  const get = (t) => parts.find((p) => p.type === t).value;
  return { today: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** "16:00" -> 960 */
export const slotMinutes = (value) => { const [h, m] = value.split(":").map(Number); return h * 60 + m; };

/** The booking window: first and last ISO date (inclusive), today plus windowDays - 1. */
export function bookingWindow(now = Date.now()) {
  const { today } = shopNow(now);
  return { first: today, last: addDays(today, APPT.windowDays - 1) };
}

/**
 * Why a day cannot be booked, or null if it can: "invalid" (not a date), "past", "closed" (weekend / closed day),
 * "beyond" (after the window).
 */
export function dayProblem(iso, now = Date.now()) {
  if (!isIsoDate(iso)) return "invalid";
  const { first, last } = bookingWindow(now);
  if (iso < first) return "past";
  if (iso > last) return "beyond";
  if (APPT.weekdaysOnly && !OPEN_DAYS.includes(weekdayOf(iso))) return "closed";
  return null;
}

/** True if the slot on that day has already started (only possible today). Start time counts as started. */
export function slotStarted(iso, value, now = Date.now()) {
  const { today, minutes } = shopNow(now);
  if (iso < today) return true;
  if (iso > today) return false;
  return minutes >= slotMinutes(value);
}

/** Open days in [from, from + windowDays - 1] that are also inside today's booking window. */
export function windowDates(from, now = Date.now()) {
  const { first, last } = bookingWindow(now);
  const start = from && from > first ? from : first;
  const out = [];
  for (let i = 0; i < APPT.windowDays; i++) {
    const iso = addDays(start, i);
    if (iso > last) break;
    if (!APPT.weekdaysOnly || OPEN_DAYS.includes(weekdayOf(iso))) out.push(iso);
  }
  return out;
}

const fmt = (o) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o });
/** "MON" */
export const weekdayShort = (iso) => fmt({ weekday: "short" }).format(isoToUtcMs(iso)).toUpperCase();
/** "Monday" */
export const weekdayLong = (iso) => fmt({ weekday: "long" }).format(isoToUtcMs(iso));
/** "Tuesday, December 1" (success frame 6:205) */
export const dayLabel = (iso) => fmt({ weekday: "long", month: "long", day: "numeric" }).format(isoToUtcMs(iso));
/** "Tue Dec 1" (order summary in 5:230) */
export const dayShort = (iso) => fmt({ weekday: "short", month: "short", day: "numeric" }).format(isoToUtcMs(iso)).replace(/,/g, "");
