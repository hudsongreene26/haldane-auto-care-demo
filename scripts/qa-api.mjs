// Appointment API tests (Prompt 06). Usage (after `npm run build`):  npm run qa:api
// 1. Fixed-clock checks: the Worker's schedule, rate-limit and cleanup code run in Node against an in-memory D1
//    stand-in (scripts/lib/d1-shim.mjs), so "past slots today", the daily limit and expiry can be shown at any hour.
// 2. Live checks: starts its own `wrangler dev --local` on port 8790 with a throwaway state folder and a throwaway env
//    file OUTSIDE the repo (random IP_HASH_SALT, Cloudflare's published Turnstile TEST secret), applies the migration
//    locally, runs every request below, then stops Wrangler and deletes the temp folder. The only outside call is
//    Turnstile siteverify with the documented dummy token.
// Writes to the brief folder's qa/: api-report.md, api-report.json, api-wrangler-log.txt. Exit code 1 on any FAIL.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readdirSync, rmSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { memoryD1 } from "./lib/d1-shim.mjs";
import { TEST_SECRET, DUMMY_TOKEN } from "./lib/turnstile-test.mjs";
import { appointment as APPT } from "../site.config.js";
import { MESSAGES, rateLimitedIn } from "../src/lib/appointment-rules.js";
import { shopNow, addDays, weekdayOf, OPEN_DAYS, slotMinutes, bookingWindow } from "../src/lib/schedule.js";
import { availability, cleanupExpired, demoTaken } from "../src/worker/lib/schedule-store.js";
import { takeToken, takeAnyPost } from "../src/worker/lib/rate-limit.js";

const SITE = resolve(import.meta.dirname, "..");
const PORT = Number(process.env.QA_API_PORT ?? 8790);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.QA_DIR ?? "../brief/qa";
mkdirSync(OUT, { recursive: true });
const isWin = process.platform === "win32";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const evidence = {};
let section = "";
function rec(name, pass, detail = "") {
  results.push({ section, name, pass: Boolean(pass), detail: String(detail ?? "") });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass || !detail ? "" : `  (${detail})`}`);
}
async function check(name, fn) {
  try { const d = await fn(); rec(name, true, typeof d === "string" ? d : ""); }
  catch (e) { rec(name, false, e?.message ?? e); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const eq = (a, b, msg) => assert(JSON.stringify(a) === JSON.stringify(b), `${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

// ============ 1. Fixed-clock checks (in Node) ============
section = "Fixed clock (Node, in-memory D1)";
console.log(`\n# ${section}`);
// Wednesday 2026-12-02, 10:00 America/Chicago (CST, UTC-6) = 16:00 UTC.
const WED_10AM = Date.UTC(2026, 11, 2, 16, 0);
const memEnv = () => ({ DB: memoryD1(join(SITE, "migrations")) });

await check("Window: 14 calendar days from today, open weekdays only, today first when open", async () => {
  const days = await availability(memEnv(), { now: WED_10AM });
  const dates = days.map((d) => d.date);
  eq(dates[0], "2026-12-02", "first day");
  eq(dates[dates.length - 1], "2026-12-15", "last day (today + 13)");
  assert(dates.every((d) => OPEN_DAYS.includes(weekdayOf(d))), "a closed day is listed");
  eq(dates.length, 10, "weekdays in 14 days");
  assert(days.every((d) => d.slots.length === 6), "six slots per day");
  return dates.join(" ");
});
await check("Past slots today are taken (Wed 10:00: 7:30 and 9:00 started, 10:30 not)", async () => {
  const [today] = await availability(memEnv(), { now: WED_10AM, mode: "live" });   // live: no demo pattern, only time
  eq(today.taken, ["07:30", "09:00"], "taken today");
  const [, tomorrow] = await availability(memEnv(), { now: WED_10AM, mode: "live" });
  eq(tomorrow.taken, [], "tomorrow untouched");
  return "today taken = 07:30, 09:00";
});
await check("Demo pattern is repeatable and every 14-day window has at least one Full weekday (60 start dates)", async () => {
  for (let i = 0; i < 60; i++) {
    const now = WED_10AM + i * 86400000;
    const a = await availability(memEnv(), { now });
    const b = await availability(memEnv(), { now });
    eq(a, b, "same input, same answer");
    assert(a.some((d) => d.full), `no Full day in window starting ${a[0].date}`);
  }
  const sample = await availability(memEnv(), { now: WED_10AM });
  evidence.demoPattern = sample.map((d) => `${d.date} ${d.full ? "FULL" : d.taken.join(",") || "-"}`);
  return `window from 2026-12-02: ${sample.filter((d) => d.full).map((d) => d.date).join(", ")} Full`;
});
await check("`from` later than today shifts the view but never past the booking window", async () => {
  const days = await availability(memEnv(), { now: WED_10AM, from: "2026-12-09" });
  eq([days[0].date, days[days.length - 1].date], ["2026-12-09", "2026-12-15"], "from..last");
});
await check("Rate limit: 5 per 10 minutes, 6th refused with Retry-After, allowed again after 10 minutes", async () => {
  const env = memEnv();
  for (let i = 0; i < 5; i++) assert((await takeToken(env, "k", WED_10AM + i * 1000)).allowed, `attempt ${i + 1} refused`);
  const sixth = await takeToken(env, "k", WED_10AM + 5000);
  assert(!sixth.allowed && sixth.retryAfterSeconds > 0 && sixth.retryAfterSeconds <= 600, `6th: ${JSON.stringify(sixth)}`);
  assert((await takeToken(env, "k", WED_10AM + 601000)).allowed, "not allowed after 10 minutes");
  return `6th Retry-After ${sixth.retryAfterSeconds}s`;
});
await check("Rate limit: 20 per day (spaced 11 minutes apart), 21st refused", async () => {
  const env = memEnv();
  const start = Date.UTC(2026, 11, 2, 13, 0);   // 07:00 Chicago
  for (let i = 0; i < 20; i++) assert((await takeToken(env, "d", start + i * 660000)).allowed, `attempt ${i + 1} refused`);
  const r = await takeToken(env, "d", start + 20 * 660000);
  assert(!r.allowed && r.retryAfterSeconds > 600, `21st: ${JSON.stringify(r)}`);
  return `21st Retry-After ${r.retryAfterSeconds}s`;
});
await check("All-POST cap (Prompt 09): 60 per 10 minutes, 61st refused with Retry-After; separate from the counted limit", async () => {
  const env = memEnv();
  for (let i = 0; i < 60; i++) assert((await takeAnyPost(env, "a", WED_10AM + i * 1000)).allowed, `post ${i + 1} refused`);
  const r = await takeAnyPost(env, "a", WED_10AM + 60000);
  assert(!r.allowed && r.retryAfterSeconds > 0 && r.retryAfterSeconds <= 600, `61st: ${JSON.stringify(r)}`);
  assert((await takeToken(env, "a", WED_10AM + 61000)).allowed, "counted limit affected by the all-POST rows");
  assert((await takeAnyPost(env, "a", WED_10AM + 601000)).allowed, "not allowed after 10 minutes");
  return `61st Retry-After ${r.retryAfterSeconds}s`;
});
await check("Cleanup: deletes expired requests and rate rows over 24 h old, keeps live ones", async () => {
  const env = memEnv();
  const ins = (ref, exp) => env.DB.raw.prepare(
    `INSERT INTO appointments (reference, service, day, time, name, phone, vehicle, consent_at, created_at, expires_at)
     VALUES (?, 'brakes', '2026-12-03', '09:00', 'x', '5075550100', 'v', ?, ?, ?)`).run(ref, "2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z", exp);
  ins("HAC-OLD222", "2026-12-02T15:00:00.000Z");
  ins("HAC-NEW333", "2026-12-03T15:00:00.000Z");
  env.DB.raw.prepare("INSERT INTO rate_events (key_hash, at) VALUES ('a', '2026-11-30T00:00:00.000Z'), ('b', '2026-12-02T15:00:00.000Z')").run();
  const r = await cleanupExpired(env, WED_10AM);
  eq(r, { deleted: 1, rateEventsDeleted: 1 }, "counts");
  eq(env.DB.raw.prepare("SELECT reference FROM appointments").all().map((x) => x.reference), ["HAC-NEW333"], "left");
});

// ============ 2. Live Worker ============
const TMP = mkdtempSync(join(tmpdir(), "qa-api-"));
const STATE = join(TMP, "state");
const ENV_FILE = join(TMP, "test.env");
let wrangler;
let log = "";
const pii = new Set();

function wranglerCli(args) {
  return execFileSync(isWin ? "npx.cmd" : "npx", ["wrangler", ...args], { cwd: SITE, encoding: "utf8", shell: isWin, input: "", timeout: 120000, env: { ...process.env, CI: "1" } });
}
async function startServer() {
  wrangler = spawn(isWin ? "npx.cmd" : "npx", ["wrangler", "dev", "--local", "--port", String(PORT), "--ip", "127.0.0.1",
    "--persist-to", `"${STATE}"`, "--env-file", `"${ENV_FILE}"`, "--show-interactive-dev-session=false"],
  { cwd: SITE, shell: isWin, env: { ...process.env, CI: "1" } });
  wrangler.stdout.on("data", (d) => { log += d; });
  wrangler.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${BASE}/api/availability`, { signal: AbortSignal.timeout(3000) })).ok) return; } catch {}
    if (wrangler.exitCode !== null) throw new Error(`wrangler dev exited (${wrangler.exitCode}): ${log.slice(-400)}`);
    await sleep(500);
  }
  throw new Error(`wrangler dev did not start: ${log.slice(-400)}`);
}
function stopServer() {
  if (!wrangler) return;
  try { isWin ? execFileSync("taskkill", ["/pid", String(wrangler.pid), "/T", "/F"], { stdio: "ignore" }) : wrangler.kill("SIGTERM"); } catch {}
  wrangler = undefined;
}
const d1Path = () => { const dir = join(STATE, "v3/d1/miniflare-D1DatabaseObject"); return join(dir, readdirSync(dir).find((f) => /^[0-9a-f]{64}\.sqlite$/.test(f))); };
const sql = (q, ...a) => { const h = new DatabaseSync(d1Path(), { readOnly: true }); try { return h.prepare(q).all(...a); } finally { h.close(); } };
const sqlWrite = (q, ...a) => { const h = new DatabaseSync(d1Path()); try { return h.prepare(q).run(...a); } finally { h.close(); } };
const rows = () => sql("SELECT COUNT(*) AS n FROM appointments")[0].n;

let ipN = 10;
const nextIp = () => `203.0.113.${ipN++}`;
async function call(method, path, { body, raw, ip = nextIp(), headers = {} } = {}) {
  pii.add(ip);
  const h = { "CF-Connecting-IP": ip, ...headers };
  let payload;
  if (raw !== undefined) payload = raw;
  else if (body !== undefined) { payload = JSON.stringify(body); h["Content-Type"] ??= "application/json"; }
  const res = await fetch(BASE + path, { method, headers: h, body: payload });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: Object.fromEntries(res.headers) };
}
const PERSON = { name: "Robin Tester", phone: "(507) 555-0114", email: "robin.tester@example.com", vehicle: "2016 Honda Civic", note: "Squeal when braking, started last week." };
for (const v of Object.values(PERSON)) pii.add(v);
pii.add("5075550114");
const req = (slot, over = {}) => ({ service: "brakes", day: slot.day, time: slot.time, ...PERSON, consent: true, turnstileToken: DUMMY_TOKEN, website: "", ...over });
const post = (body, opts = {}) => call("POST", "/api/appointment", { body, ...opts });
const mask = (s) => (s == null ? s : String(s).replace(/[A-Za-z0-9]/g, (c, i) => (i < 1 ? c : "*")));

let freeSlots = [];
let window = [];
async function refresh() {
  const r = await call("GET", "/api/availability");
  window = r.json.days;
  freeSlots = window.flatMap((d) => d.slots.filter((s) => !s.taken).map((s) => ({ day: d.date, time: s.value })));
}
const takeFree = () => { const s = freeSlots.shift(); assert(s, "no free slot left in the window"); return s; };

try {
  writeFileSync(ENV_FILE, `IP_HASH_SALT=${randomBytes(32).toString("base64")}\nTURNSTILE_SECRET_KEY=${TEST_SECRET.pass}\n`);
  wranglerCli(["d1", "migrations", "apply", "haldane-auto-care-leads", "--local", "--persist-to", `"${STATE}"`]);
  console.log("(migration applied; starting wrangler dev on port " + PORT + ")");
  await startServer();
  await refresh();

  // ---------- availability ----------
  section = "GET /api/availability (local Worker)";
  console.log(`\n# ${section}`);
  const now = Date.now();
  const { today, minutes } = shopNow(now);
  const { first, last } = bookingWindow(now);
  await check("Shape: ok, today, from, to, six slots, days[] with date/weekday/label/full/taken/slots; no-store, noindex", async () => {
    const r = await call("GET", "/api/availability");
    eq(r.status, 200, "status");
    for (const k of ["ok", "mode", "timeZone", "today", "from", "to", "slots", "days"]) assert(k in r.json, `missing ${k}`);
    eq(r.json.slots.map((s) => s.label), ["7:30 AM", "9:00 AM", "10:30 AM", "1:00 PM", "2:30 PM", "4:00 PM"], "slot labels");
    const d = r.json.days[0];
    for (const k of ["date", "weekday", "label", "full", "taken", "slots"]) assert(k in d, `day missing ${k}`);
    eq(r.headers["cache-control"], "no-store", "cache-control");
    eq(r.headers["x-robots-tag"], "noindex, nofollow", "x-robots-tag");
    eq(r.headers["access-control-allow-origin"], undefined, "no CORS header");
    evidence.availabilitySample = { today: r.json.today, from: r.json.from, to: r.json.to, firstDay: d };
    return `today ${r.json.today}, ${r.json.days.length} open days ${r.json.from}..${r.json.to}`;
  });
  await check("14-day window, weekdays only, matching the shop calendar", async () => {
    const want = [];
    for (let i = 0; i < 14; i++) { const d = addDays(first, i); if (OPEN_DAYS.includes(weekdayOf(d))) want.push(d); }
    eq(window.map((d) => d.date), want, "dates");
    assert(window[window.length - 1].date <= last, "past the window");
  });
  await check("Full days present and every Full day has all six slots taken", async () => {
    const full = window.filter((d) => d.full);
    assert(full.length >= 1, "no Full day");
    assert(full.every((d) => d.taken.length === 6), "Full day with a free slot");
    const later = window.filter((d) => d.date !== today);   // today also has started slots
    eq(later.map((d) => d.taken), later.map((d) => demoTaken(d.date)), "taken equals the demo pattern (no requests yet)");
    return full.map((d) => d.date).join(", ");
  });
  await check("Past slots today are taken (live clock)", async () => {
    const t = window.find((d) => d.date === today);
    if (!t) return `today ${today} is closed (weekend), so not listed; the fixed-clock check above covers this`;
    const started = APPT.slots.filter((s) => minutes >= slotMinutes(s.value)).map((s) => s.value);
    assert(started.every((s) => t.taken.includes(s)), `started ${started} not all taken`);
    return `started: ${started.join(",") || "none"}`;
  });
  await check("Bad `from` gives 400 invalid_from", async () => {
    const r = await call("GET", "/api/availability?from=2026-13-40");
    eq([r.status, r.json.error], [400, "invalid_from"], "status");
  });

  // ---------- valid submission ----------
  section = "POST /api/appointment (local Worker)";
  console.log(`\n# ${section}`);
  const slotA = takeFree();
  let refA;
  await check("Valid submission: 201, reference HAC-XXXXXX, summary, saved row (personal fields masked below)", async () => {
    const before = rows();
    const r = await post(req(slotA));
    eq(r.status, 201, `status (${r.text})`);
    assert(/^HAC-[2346789ACDEFGHJKMNPQRTUVWXYZ]{6}$/.test(r.json.reference), `reference ${r.json.reference}`);
    eq(r.json.confirmByText, MESSAGES.received, "confirmByText");
    eq([r.json.summary.serviceLabel, r.json.summary.day, r.json.summary.time, r.json.summary.callBack], ["Brakes", slotA.day, slotA.time, "(507) 555-0114"], "summary");
    eq(rows(), before + 1, "row count");
    const [row] = sql("SELECT * FROM appointments WHERE reference = ?", r.json.reference);
    eq([row.phone, row.status, row.notify_status, row.mode], ["5075550114", "new", "skipped", "demo"], "row fields (no NOTIFY_TO in this env: notification skipped)");
    const hours = (Date.parse(row.expires_at) - Date.parse(row.created_at)) / 3600000;
    eq(hours, 24, "demo expiry hours");
    refA = r.json.reference;
    evidence.savedRow = { ...row, name: mask(row.name), phone: mask(row.phone), email: mask(row.email), vehicle: mask(row.vehicle), note: mask(row.note) };
    evidence.successBody = { ...r.json, summary: { ...r.json.summary, vehicle: mask(r.json.summary.vehicle), callBack: mask(r.json.summary.callBack) } };
    return `${r.json.reference}, expires in ${hours} h`;
  });
  await check("Availability marks that slot taken after the successful submission", async () => {
    const r = await call("GET", "/api/availability");
    const d = r.json.days.find((x) => x.date === slotA.day);
    assert(d.taken.includes(slotA.time), "slot not taken");
    return `${slotA.day} ${slotA.time} taken`;
  });
  await check("Same slot submitted again is rejected: 409 slot_unavailable with fresh availability", async () => {
    const before = rows();
    const r = await post(req(slotA, { name: "Second Person" }));
    pii.add("Second Person");
    eq([r.status, r.json.error], [409, "slot_unavailable"], "status");
    eq(r.json.availability.date, slotA.day, "availability day");
    assert(r.json.availability.taken.includes(slotA.time), "fresh availability shows it taken");
    eq(rows(), before, "no row");
    return r.json.message;
  });
  await check("Demo-taken slot returns 409 with fresh availability for that day", async () => {
    const d = window.find((x) => !x.full && x.slots.some((s) => s.taken && x.date !== today));
    const s = d.slots.find((x) => x.taken);
    const r = await post(req({ day: d.date, time: s.value }));
    eq([r.status, r.json.error, r.json.availability.date], [409, "slot_unavailable", d.date], "409");
    return r.json.message;
  });
  await check("Full day returns 409 with the Figma full-day wording (5:119)", async () => {
    const d = window.find((x) => x.full && x.date !== today);
    const r = await post(req({ day: d.date, time: "13:00" }));
    eq([r.status, r.json.error], [409, "slot_unavailable"], "status");
    assert(/is fully booked\. (Try .+, or call|Call) \(507\) 555-0177 for a same-day spot\.$/.test(r.json.message), r.json.message);
    return r.json.message;
  });

  // ---------- validation ----------
  const slotV = takeFree();     // reserved for requests that must fail before the slot check (never saved)
  const slotT = takeFree();     // reserved for honeypot / Turnstile / rate-limit requests (must never be saved)
  const firstClosed = (() => { for (let i = 0; i < 14; i++) { const d = addDays(first, i); if (!OPEN_DAYS.includes(weekdayOf(d))) return d; } })();
  const beyond = (() => { for (let i = 14; i < 21; i++) { const d = addDays(first, i); if (OPEN_DAYS.includes(weekdayOf(d))) return d; } })();
  const cases = [
    ["service missing", { service: "" }, "service", MESSAGES.service],
    ["service not one of the six", { service: "transmission" }, "service", MESSAGES.service],
    ["day missing", { day: "" }, "day", MESSAGES.day],
    ["past day (yesterday)", { day: addDays(first, -1) }, "day", MESSAGES.dayNotOffered],
    [`weekend day (${firstClosed})`, { day: firstClosed }, "day", MESSAGES.dayNotOffered],
    [`day outside 14 days (${beyond})`, { day: beyond }, "day", MESSAGES.dayNotOffered],
    ["day not a real date", { day: "2026-02-30" }, "day", MESSAGES.dayNotOffered],
    ["bad time (08:00)", { time: "08:00" }, "time", MESSAGES.time],
    ["name empty", { name: "   " }, "name", MESSAGES.name],
    ["name over 80 characters", { name: "N".repeat(81) }, "name", MESSAGES.nameLong],
    ["name with a control character", { name: "Robin\u0007Tester" }, "name", MESSAGES.badChars],
    ["9-digit phone", { phone: "507-555-011" }, "phone", MESSAGES.phone],
    ["phone with letters", { phone: "507-555-CALL" }, "phone", MESSAGES.phone],
    ["bad email", { email: "robin@" }, "email", MESSAGES.email],
    ["vehicle empty", { vehicle: "" }, "vehicle", MESSAGES.vehicle],
    ["501-character note", { note: "x".repeat(501) }, "note", MESSAGES.noteLong],
    ["note with a control character", { note: "brakes\u0000" }, "note", MESSAGES.badChars],
    ["consent false", { consent: false }, "consent", MESSAGES.consent],
    ["consent as the string \"true\"", { consent: "true" }, "consent", MESSAGES.consent],
  ];
  for (const [label, over, field, message] of cases) {
    await check(`400 on ${field} only: ${label}`, async () => {
      const before = rows();
      const r = await post(req(slotV, over));
      eq(r.status, 400, `status (${r.text.slice(0, 120)})`);
      eq([r.json.error, r.json.errors], ["invalid", { [field]: message }], "errors");
      eq(rows(), before, "nothing stored");
    });
  }
  await check("500-character note and a note with line breaks are accepted by the rules (201)", async () => {
    const r = await post(req(takeFree(), { note: "y".repeat(498) + "\r\nz" }));
    eq(r.status, 201, r.text);
  });
  await check("Every failing field at once (empty request with a token): all errors and the summary line", async () => {
    const r = await post({ turnstileToken: DUMMY_TOKEN, phone: "507-555", consent: false });
    eq(r.status, 400, "status");
    eq(Object.keys(r.json.errors), ["service", "day", "time", "name", "phone", "vehicle", "consent"], "fields");
    eq(r.json.message, "7 things need fixing: what the car needs, day, time, name, phone number, vehicle and consent.", "summary");
    evidence.allErrors = r.json;
  });
  await check("Figma 5:230 summary wording: phone and consent only", async () => {
    const r = await post(req(slotV, { phone: "507-555", consent: false }));
    eq(r.json.message, "2 things need fixing: phone number and consent.", "summary");
  });

  // ---------- honeypot, Turnstile ----------
  await check("Honeypot filled: looks like success (201, same shape), no row saved", async () => {
    const before = rows();
    const r = await post(req(slotT, { website: "http://spam.example" }));
    eq(r.status, 201, "status");
    eq(Object.keys(r.json).sort(), ["confirmByText", "mode", "ok", "reference", "summary"], "shape");
    assert(/^HAC-/.test(r.json.reference), "reference");
    eq(rows(), before, "no row");
  });
  await check("Missing Turnstile token: 403 spam_check_failed, nothing stored", async () => {
    const before = rows();
    const r = await post(req(slotT, { turnstileToken: undefined }));
    eq([r.status, r.json.error, r.json.message], [403, "spam_check_failed", MESSAGES.spamCheckFailed], "403");
    eq(rows(), before, "no row");
  });

  // ---------- rate limit ----------
  // Prompt 09: requests that fail validation are not counted; requests that reach Turnstile or the save are.
  const ipR = "198.51.100.7";
  await check("Limiter: five invalid posts, then a valid one from the same visitor succeeds (201)", async () => {
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await post({ turnstileToken: DUMMY_TOKEN }, { ip: ipR })).status);
    eq(codes, [400, 400, 400, 400, 400], "five invalid");
    const r = await post(req(takeFree()), { ip: ipR });
    eq(r.status, 201, `valid after five invalid (${r.text.slice(0, 120)})`);
    return `400 x5, then 201 ${r.json.reference}`;
  });
  await check("Limiter: sixth counted post inside 10 minutes refused: 429 rate_limited with Retry-After", async () => {
    // Counted 1 = the 201 above; counted 2-5 = valid bodies without a token (reach Turnstile, 403); 6th = 429.
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await post(req(slotT, { turnstileToken: undefined }), { ip: ipR })).status);
    eq(codes, [403, 403, 403, 403], "counted 2-5");
    const r = await post(req(slotT), { ip: ipR });
    const ra = Number(r.headers["retry-after"]);
    eq([r.status, r.json.error, r.json.message], [429, "rate_limited", rateLimitedIn(ra)], "sixth counted");
    assert(ra > 0 && ra <= 600, `Retry-After ${r.headers["retry-after"]}`);
    const invalid = await post({ turnstileToken: DUMMY_TOKEN }, { ip: ipR });
    eq(invalid.status, 400, "an invalid post from the limited visitor is still answered with its field errors");
    const other = await post({ turnstileToken: DUMMY_TOKEN });
    eq(other.status, 400, "another visitor is not limited");
    const stored = sql("SELECT key_hash, kind FROM rate_events");
    assert(stored.every((x) => /^[0-9a-f]{64}$/.test(x.key_hash)), "key is not a hash");
    assert(stored.some((x) => x.kind === "any") && stored.some((x) => x.kind === "counted"), "both kinds stored");
    return `Retry-After ${ra}s; stored key ${stored[0].key_hash.slice(0, 12)}... (hash, no IP); kinds any + counted`;
  });
  await check("Limiter: 61st post of any kind inside 10 minutes refused: 429 with Retry-After", async () => {
    const ip = "198.51.100.61";
    const codes = new Map();
    for (let i = 0; i < 60; i++) { const st = (await post({ turnstileToken: DUMMY_TOKEN }, { ip })).status; codes.set(st, (codes.get(st) ?? 0) + 1); }
    eq([...codes], [[400, 60]], "first 60 answered normally");
    const r = await post(req(slotT), { ip });
    const ra = Number(r.headers["retry-after"]);
    eq([r.status, r.json.error, r.json.message], [429, "rate_limited", rateLimitedIn(ra)], "61st");
    assert(ra > 0 && ra <= 600, `Retry-After ${r.headers["retry-after"]}`);
    const bad = await call("POST", "/api/appointment", { raw: "{not json", headers: { "Content-Type": "application/json" }, ip });
    eq(bad.status, 429, "a malformed post is capped too");
    return `400 x60, then 429 Retry-After ${ra}s`;
  });

  // ---------- methods, content type, size, origin ----------
  for (const [method, path] of [["GET", "/api/appointment"], ["PUT", "/api/appointment"], ["DELETE", "/api/appointment"], ["OPTIONS", "/api/appointment"], ["POST", "/api/availability"]]) {
    await check(`Wrong method ${method} ${path}: 405 with Allow`, async () => {
      const r = await call(method, path);
      eq(r.status, 405, "status");
      assert(r.headers.allow, "Allow header");
      return `Allow: ${r.headers.allow}`;
    });
  }
  await check("Unknown API path: 404", async () => eq((await call("GET", "/api/nope")).status, 404, "status"));
  await check("Oversized body (5 KB): 413 too_large, nothing stored", async () => {
    const before = rows();
    const r = await post(req(slotV, { note: "x".repeat(5000) }));
    eq([r.status, r.json.error], [413, "too_large"], "status");
    eq(rows(), before, "no row");
  });
  await check("Non-JSON content type (form encoded): 415", async () => {
    const r = await call("POST", "/api/appointment", { raw: "service=brakes", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    eq([r.status, r.json.error], [415, "unsupported_media_type"], "status");
  });
  await check("Malformed JSON with a JSON content type: 400 bad_json", async () => {
    const r = await call("POST", "/api/appointment", { raw: "{not json", headers: { "Content-Type": "application/json" } });
    eq([r.status, r.json.error], [400, "bad_json"], "status");
  });
  await check("JSON array instead of an object: 400 bad_json", async () => {
    const r = await call("POST", "/api/appointment", { raw: "[1,2]", headers: { "Content-Type": "application/json" } });
    eq([r.status, r.json.error], [400, "bad_json"], "status");
  });
  await check("Cross-origin browser request (Origin https://evil.example): 403, no CORS headers", async () => {
    const r = await post(req(slotV), { headers: { Origin: "https://evil.example" } });
    eq([r.status, r.json.error, r.headers["access-control-allow-origin"]], [403, "forbidden_origin", undefined], "status");
  });
  await check("Same-origin browser request (Origin matches): accepted", async () => {
    const r = await post(req(takeFree()), { headers: { Origin: BASE } });
    eq(r.status, 201, r.text);
  });

  // ---------- expiry ----------
  section = "Expiry and cleanup (local Worker)";
  console.log(`\n# ${section}`);
  const slotE = takeFree();
  await check("A row with a past expires_at is ignored by availability", async () => {
    sqlWrite(`INSERT INTO appointments (reference, service, day, time, name, phone, vehicle, consent_at, created_at, expires_at)
      VALUES ('HAC-EXPRD2', 'brakes', ?, ?, 'Expired Row', '5075550100', 'Test car', ?, ?, ?)`,
    slotE.day, slotE.time, new Date(Date.now() - 2 * 86400000).toISOString(), new Date(Date.now() - 2 * 86400000).toISOString(), new Date(Date.now() - 3600000).toISOString());
    pii.add("Expired Row");
    const r = await call("GET", "/api/availability");
    const d = r.json.days.find((x) => x.date === slotE.day);
    assert(!d.taken.includes(slotE.time), "expired row still holds the slot");
    eq(sql("SELECT COUNT(*) AS n FROM appointments WHERE reference = 'HAC-EXPRD2'")[0].n, 1, "row is still there before cleanup");
    return `${slotE.day} ${slotE.time} free while HAC-EXPRD2 (expired) is still stored`;
  });
  await check("The scheduled cleanup handler removes it (live rows stay)", async () => {
    const live = rows() - 1;
    const r = await fetch(`${BASE}/cdn-cgi/local/scheduled?cron=${encodeURIComponent("17 * * * *")}`);
    assert(r.ok, `scheduled answered ${r.status}`);
    for (let i = 0; i < 20 && sql("SELECT COUNT(*) AS n FROM appointments WHERE reference = 'HAC-EXPRD2'")[0].n; i++) await sleep(250);
    eq(sql("SELECT COUNT(*) AS n FROM appointments WHERE reference = 'HAC-EXPRD2'")[0].n, 0, "expired row deleted");
    eq(rows(), live, "live rows kept");
    assert(sql("SELECT reference FROM appointments WHERE reference = ?", refA).length === 1, "valid request kept");
    return `expired row deleted; ${live} live rows kept`;
  });

  // ---------- Turnstile rejections (Worker restarted with Cloudflare's always-fail / token-spent TEST secrets) ----------
  section = "Turnstile rejections (local Worker, test secrets that always fail)";
  console.log(`\n# ${section}`);
  for (const [label, secret, reason] of [["always-fail test secret", TEST_SECRET.fail, "failed"], ["token-already-spent test secret", TEST_SECRET.spent, "timeout-or-duplicate"]]) {
    stopServer();
    await sleep(1500);
    writeFileSync(ENV_FILE, `IP_HASH_SALT=${randomBytes(32).toString("base64")}\nTURNSTILE_SECRET_KEY=${secret}\n`);
    await startServer();
    await check(`Failing Turnstile token (${label}, siteverify says ${reason}): 403 spam_check_failed, nothing stored`, async () => {
      const before = rows();
      const r = await post(req(slotT));
      eq([r.status, r.json.error, r.json.message], [403, "spam_check_failed", MESSAGES.spamCheckFailed], `status (${r.text.slice(0, 120)})`);
      eq(rows(), before, "no row");
    });
  }
  stopServer();
  await sleep(1500);
  writeFileSync(ENV_FILE, `IP_HASH_SALT=${randomBytes(32).toString("base64")}\nTURNSTILE_SECRET_KEY=${TEST_SECRET.pass}\n`);
  await startServer();

  // ---------- logs ----------
  section = "Logs (local Worker output)";
  console.log(`\n# ${section}`);
  await check("Worker console output has no name, phone, email, vehicle, note or IP from any request", async () => {
    await post(req(takeFree(), { name: "Logcheck Person", email: "logcheck@example.com", note: "Logcheck note text" }), { ip: "192.0.2.55" });
    ["Logcheck Person", "logcheck@example.com", "Logcheck note text", "192.0.2.55"].forEach((x) => pii.add(x));
    await sleep(500);
    const found = [...pii].filter((s) => log.includes(s));
    assert(found.length === 0, `found in logs: ${found.map((f) => f.slice(0, 6) + "...").join(", ")}`);
    const lines = log.split(/\r?\n/).filter((l) => l.includes('"evt"'));
    evidence.logSample = lines.slice(-6);
    return `${pii.size} personal values checked against ${lines.length} Worker log lines`;
  });
} catch (e) {
  rec(`Live run aborted: ${e?.message ?? e}`, false);
} finally {
  stopServer();
  await sleep(500);
  writeFileSync(join(OUT, "api-wrangler-log.txt"), log);
  try { rmSync(TMP, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); }
  catch { evidence.tempLeftBehind = "temporary test state could not be deleted (locked); it holds only test data and the throwaway salt"; }
}

// ============ report ============
const passed = results.filter((r) => r.pass).length;
const summary = `${passed}/${results.length} passed`;
writeFileSync(join(OUT, "api-report.json"), JSON.stringify({ generated: new Date().toISOString(), base: BASE, summary, results, evidence }, null, 2));
let md = `# Appointment API tests (Prompts 06 and 09)\n\nGenerated ${new Date().toISOString()} against ${BASE} (wrangler dev --local, throwaway state). ${summary}.\n`;
let last = "";
for (const r of results) {
  if (r.section !== last) { md += `\n## ${r.section}\n`; last = r.section; }
  md += `- ${r.pass ? "PASS" : "FAIL"} ${r.name}${r.detail ? ` — ${r.detail}` : ""}\n`;
}
md += `\n## Evidence\n\nSaved row (personal fields masked):\n\n\`\`\`json\n${JSON.stringify(evidence.savedRow, null, 2)}\n\`\`\`\n`;
md += `\nSuccess response (personal fields masked):\n\n\`\`\`json\n${JSON.stringify(evidence.successBody, null, 2)}\n\`\`\`\n`;
md += `\nAll errors at once:\n\n\`\`\`json\n${JSON.stringify(evidence.allErrors, null, 2)}\n\`\`\`\n`;
md += `\nDemo pattern, window from Wed 2026-12-02 (fixed clock):\n\n\`\`\`\n${(evidence.demoPattern ?? []).join("\n")}\n\`\`\`\n`;
md += `\nLast Worker log lines:\n\n\`\`\`\n${(evidence.logSample ?? []).join("\n")}\n\`\`\`\n`;
if (evidence.tempLeftBehind) md += `\nNote: ${evidence.tempLeftBehind}\n`;
writeFileSync(join(OUT, "api-report.md"), md);
console.log(`\n${summary}. Report: qa/api-report.md`);
process.exitCode = passed === results.length ? 0 : 1;
