// Unit tests for getStatus (src/lib/hours.js). Node only, no test framework: node:assert plus a printed table.
// Times are given as UTC instants and checked against America/Chicago wall-clock time (CST = UTC-6, CDT = UTC-5).
// Run: npm run test:hours   (exit code 1 on any failure)
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { getStatus, STATIC_STATUS, zonedParts } from "../src/lib/hours.js";

const OPEN = "OPEN NOW · CLOSES 5:30 PM TODAY";
const TODAY = "CLOSED · OPENS 7:30 AM TODAY";
const TOMORROW = "CLOSED · OPENS 7:30 AM TOMORROW";
const MON = "CLOSED · OPENS MON 7:30 AM";

// [label, UTC instant, expected text, expected state]
const cases = [
  ["Mon 2026-11-30 07:29 CST", "2026-11-30T13:29:00Z", TODAY, "closed"],
  ["Mon 2026-11-30 07:30 CST", "2026-11-30T13:30:00Z", OPEN, "open"],
  ["Mon 2026-11-30 17:29 CST", "2026-11-30T23:29:00Z", OPEN, "open"],
  ["Mon 2026-11-30 17:30 CST", "2026-11-30T23:30:00Z", TOMORROW, "closed"],
  ["Thu 2026-12-03 18:00 CST", "2026-12-04T00:00:00Z", TOMORROW, "closed"],
  ["Fri 2026-12-04 18:00 CST", "2026-12-05T00:00:00Z", MON, "closed"],
  ["Sat 2026-12-05 12:00 CST", "2026-12-05T18:00:00Z", MON, "closed"],
  ["Sun 2026-12-06 12:00 CST", "2026-12-06T18:00:00Z", MON, "closed"],
  ["Mon 2026-11-30 00:00 CST (midnight)", "2026-11-30T06:00:00Z", TODAY, "closed"],
  ["Fri 2026-12-04 17:29 CST", "2026-12-04T23:29:00Z", OPEN, "open"],
  // Daylight saving starts Sun 2027-03-14 (CST -> CDT). Same wall-clock 7:30 needs a different UTC hour.
  ["Fri 2027-03-12 07:30 CST (before DST start)", "2027-03-12T13:30:00Z", OPEN, "open"],
  ["Mon 2027-03-15 07:30 CDT (after DST start)", "2027-03-15T12:30:00Z", OPEN, "open"],
  ["Mon 2027-03-15 07:29 CDT (after DST start)", "2027-03-15T12:29:00Z", TODAY, "closed"],
  ["Mon 2027-03-15 13:30Z = 08:30 CDT, would be 07:30 CST", "2027-03-15T13:30:00Z", OPEN, "open"],
  // Daylight saving ends Sun 2026-11-01 (CDT -> CST).
  ["Fri 2026-10-30 17:30 CDT (before DST end)", "2026-10-30T22:30:00Z", MON, "closed"],
  ["Fri 2026-10-30 17:29 CDT (before DST end)", "2026-10-30T22:29:00Z", OPEN, "open"],
  ["Mon 2026-11-02 07:30 CST (after DST end)", "2026-11-02T13:30:00Z", OPEN, "open"],
  ["Mon 2026-11-02 12:30Z = 06:30 CST, would be 07:30 CDT", "2026-11-02T12:30:00Z", TODAY, "closed"],
];

const OUT = process.env.QA_DIR ?? "../brief/qa";
const lines = [];
const log = (l = "") => { lines.push(l); console.log(l); };
let failed = 0;
log(`getStatus(now), shop time zone America/Chicago, run ${new Date().toISOString()}\n`);
for (const [label, iso, text, state] of cases) {
  const got = getStatus(new Date(iso));
  const z = zonedParts(new Date(iso));
  const wall = `${["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][z.day]} ${String(Math.floor(z.minutes / 60)).padStart(2, "0")}:${String(z.minutes % 60).padStart(2, "0")}`;
  let ok = true;
  try { assert.equal(got.text, text); assert.equal(got.state, state); } catch { ok = false; failed++; }
  log(`${ok ? "ok  " : "FAIL"} ${label.padEnd(52)} ${iso}  wall ${wall}  -> ${got.state.padEnd(6)} ${got.text}${ok ? "" : `   (expected ${state} ${text})`}`);
}

// Every output must be one of the allowed strings (the browser check uses the same list).
const allowed = new Set([OPEN, TODAY, TOMORROW, MON]);
for (let t = Date.UTC(2026, 10, 29); t < Date.UTC(2026, 11, 6); t += 15 * 60000) {
  const s = getStatus(new Date(t)).text;
  if (!allowed.has(s)) { failed++; log(`FAIL sweep ${new Date(t).toISOString()} -> ${s}`); }
}
log(`\nsweep: one week in 15-minute steps, every result is an allowed string: ${failed ? "see failures" : "ok"}`);
log(`static (JS off) line: ${STATIC_STATUS}`);
log(failed ? `\n${failed} failure(s).` : `\nAll ${cases.length} cases passed.`);
try { writeFileSync(`${OUT}/hours-tests.txt`, lines.join("\n") + "\n"); } catch {}
process.exitCode = failed ? 1 : 0;
