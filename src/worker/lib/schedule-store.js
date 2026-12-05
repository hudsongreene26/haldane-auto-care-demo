// Availability and storage for appointment requests (D1 table `appointments`).
// A slot is taken when: the demo pattern marks it (demo mode only), a live (not expired) request holds it, or it has
// already started today. Expired rows are ignored by every read and deleted by the hourly cron (cleanupExpired).
import { appointment as APPT } from "../../../site.config.js";
import { windowDates, slotStarted, weekdayShort, dayLabel, dayNumber } from "../../lib/schedule.js";

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();

// ---------- demo pattern ----------
// Fixed and repeatable (same date, same answer, on every machine). Demo mode only.
//   Full day:   dayNumber % 5 === 2. Any 14 calendar days hold two or three such dates five days apart, so at least
//               one weekday in the window is Full.
//   Taken slot: (dayNumber * 7 + slotIndex * 3) % 5 === 0 on the other days (about one slot in five).
export function demoTaken(isoDay) {
  const n = dayNumber(isoDay);
  if (n % 5 === 2) return APPT.slots.map((s) => s.value);
  return APPT.slots.filter((_, i) => (n * 7 + i * 3) % 5 === 0).map((s) => s.value);
}

/** Slots held by live (not expired) requests, as a Map day -> Set(time). */
async function heldSlots(env, days, now) {
  const held = new Map();
  if (!days.length) return held;
  const { results } = await env.DB.prepare(
    "SELECT day, time FROM appointments WHERE day >= ?1 AND day <= ?2 AND expires_at > ?3 AND status != 'cancelled'",
  ).bind(days[0], days[days.length - 1], iso(now)).all();
  for (const r of results) {
    if (!held.has(r.day)) held.set(r.day, new Set());
    held.get(r.day).add(r.time);
  }
  return held;
}

/**
 * Availability for the open days in [from, from + 13] that are inside today's booking window.
 * @returns {Promise<Array<{ date, weekday, label, full, taken: string[], slots: Array<{ value, label, taken }> }>>}
 */
export async function availability(env, { from = null, mode = "demo", now = Date.now() } = {}) {
  const days = windowDates(from, now);
  const held = await heldSlots(env, days, now);
  return days.map((date) => {
    const demo = mode === "demo" ? demoTaken(date) : [];
    const slots = APPT.slots.map((s) => ({
      value: s.value,
      label: s.label,
      taken: demo.includes(s.value) || Boolean(held.get(date)?.has(s.value)) || slotStarted(date, s.value, now),
    }));
    const taken = slots.filter((s) => s.taken).map((s) => s.value);
    return { date, weekday: weekdayShort(date), label: dayLabel(date), full: taken.length === slots.length, taken, slots };
  });
}

// ---------- work order reference ----------
// "HAC-" + 6 characters from an alphabet without look-alikes (no 0/O, 1/I/L, 5/S, 8/B). Crypto random, rejection
// sampled so every character is equally likely. 28^6 is about 480 million; a clash is retried (UNIQUE constraint).
const ALPHABET = "2346789ACDEFGHJKMNPQRTUVWXYZ";
export function makeReference() {
  let out = "";
  const limit = 256 - (256 % ALPHABET.length);
  while (out.length < 6) {
    for (const b of crypto.getRandomValues(new Uint8Array(12))) {
      if (b < limit && out.length < 6) out += ALPHABET[b % ALPHABET.length];
    }
  }
  return `HAC-${out}`;
}

export function expiryFor(now, mode) {
  if (mode === "live") {
    const d = new Date(now);
    d.setUTCMonth(d.getUTCMonth() + APPT.liveRetentionMonths);
    return iso(d.getTime());
  }
  return iso(now + APPT.demoExpiryHours * HOUR);
}

/**
 * Save a validated request, but only if no live request already holds the slot. One INSERT ... SELECT ... WHERE NOT
 * EXISTS statement, so two requests for the same slot cannot both win.
 * @returns {Promise<{ saved: true, id: number, reference: string } | { saved: false }>}
 */
export async function saveRequest(env, data, { mode, now = Date.now() }) {
  const created = iso(now);
  for (let attempt = 0; attempt < 6; attempt++) {
    const reference = makeReference();
    try {
      const res = await env.DB.prepare(
        `INSERT INTO appointments (reference, service, day, time, name, phone, email, vehicle, note, consent_at, created_at, expires_at, mode)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10, ?11, ?12
         WHERE NOT EXISTS (
           SELECT 1 FROM appointments WHERE day = ?3 AND time = ?4 AND expires_at > ?10 AND status != 'cancelled'
         )`,
      ).bind(reference, data.service, data.day, data.time, data.name, data.phone, data.email, data.vehicle, data.note,
        created, expiryFor(now, mode), mode).run();
      if (!res.meta?.changes) return { saved: false };
      return { saved: true, id: res.meta.last_row_id, reference };
    } catch (err) {
      if (/UNIQUE constraint failed: appointments\.reference/.test(String(err?.message ?? err))) continue;
      throw err;
    }
  }
  throw new Error("reference_exhausted");
}

/** Cron: delete expired requests and rate-limit rows older than 24 hours. Safe to run often. */
export async function cleanupExpired(env, now = Date.now()) {
  const a = await env.DB.prepare("DELETE FROM appointments WHERE expires_at <= ?1").bind(iso(now)).run();
  const r = await env.DB.prepare("DELETE FROM rate_events WHERE at <= ?1").bind(iso(now - DAY)).run();
  return { deleted: a.meta?.changes ?? 0, rateEventsDeleted: r.meta?.changes ?? 0 };
}
