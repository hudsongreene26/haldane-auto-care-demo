// Per-visitor rate limits for POST /api/appointment (site.config appointment.rateLimit), two tiers (Prompt 09):
//   1. Every POST (valid or not): allPostsPerTenMinutes (60). Checked first, so bots cannot hammer validation for free.
//   2. Counted requests: perTenMinutes (5) and perDay (20). Only requests that passed validation and so reach the
//      Turnstile check or the save are counted; a visitor fixing typos is never blocked by their own mistakes.
// Cloudflare's Workers Rate Limiting binding only allows periods of 10 or 60 seconds (docs checked 2026-11-29:
// https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/), so the counts are kept in D1
// (`rate_events`, column `kind` = 'any' | 'counted', migrations/0002_rate_event_kind.sql).
// Key: SHA-256 of (secret IP_HASH_SALT, shop date, IP). The date in the key makes it a daily salt: yesterday's key
// cannot be linked to today's. The raw IP is never stored or logged; rows older than 24 hours are deleted by the cron.
import { appointment as APPT } from "../../../site.config.js";
import { shopNow } from "../../lib/schedule.js";

const TEN_MIN = 10 * 60 * 1000;
const DAY = 24 * 3600 * 1000;
const iso = (ms) => new Date(ms).toISOString();

/** Salted daily hash of the visitor's IP, or null when the salt secret is missing (the caller fails closed). */
export async function visitorKey(request, env, now = Date.now()) {
  const salt = env.IP_HASH_SALT;
  if (!salt) return null;
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const bytes = new TextEncoder().encode(`${salt}|${shopNow(now).today}|${ip}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function times(env, key, kind, since) {
  const { results } = await env.DB.prepare(
    "SELECT at FROM rate_events WHERE key_hash = ?1 AND kind = ?2 AND at > ?3 ORDER BY at ASC",
  ).bind(key, kind, iso(since)).all();
  return results.map((r) => Date.parse(r.at));
}
const record = (env, key, kind, now) =>
  env.DB.prepare("INSERT INTO rate_events (key_hash, at, kind) VALUES (?1, ?2, ?3)").bind(key, iso(now), kind).run();
/** Seconds until the oldest of the last `limit` attempts leaves the window. */
const waitFor = (list, limit, windowMs, now) => Math.max(1, Math.ceil((list[list.length - limit] + windowMs - now) / 1000));

/**
 * Tier 1: every POST. Recorded only when allowed (refused requests do not extend the block).
 * @returns {Promise<{ allowed: true } | { allowed: false, retryAfterSeconds: number }>}
 */
export async function takeAnyPost(env, key, now = Date.now()) {
  const limit = APPT.rateLimit.allPostsPerTenMinutes;
  const recent = await times(env, key, "any", now - TEN_MIN);
  if (recent.length >= limit) return { allowed: false, retryAfterSeconds: waitFor(recent, limit, TEN_MIN, now) };
  await record(env, key, "any", now);
  return { allowed: true };
}

/**
 * Tier 2: a request that passed validation. Recorded only when allowed.
 * @returns {Promise<{ allowed: true } | { allowed: false, retryAfterSeconds: number }>}
 */
export async function takeToken(env, key, now = Date.now()) {
  const { perTenMinutes, perDay } = APPT.rateLimit;
  // The key already changes daily, so "today" is every counted row with this key (capped at 24 hours for safety).
  const all = await times(env, key, "counted", now - DAY);
  const recent = all.filter((t) => t > now - TEN_MIN);
  if (all.length >= perDay) {
    // Until the shop's date changes (new key) or 24 hours after the oldest counted attempt, whichever is sooner.
    const toMidnight = (24 * 60 - shopNow(now).minutes) * 60;
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.min(toMidnight, waitFor(all, perDay, DAY, now))) };
  }
  if (recent.length >= perTenMinutes) return { allowed: false, retryAfterSeconds: waitFor(recent, perTenMinutes, TEN_MIN, now) };
  await record(env, key, "counted", now);
  return { allowed: true };
}
