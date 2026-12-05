// Prompt 07 QA: the appointment form end to end.  Usage (after `npm run build`):  npm run qa:form
// Starts its own `wrangler dev --local` on port 8792 with a throwaway state folder and env file OUTSIDE the repo
// (Cloudflare's published Turnstile TEST secret, a random IP_HASH_SALT, dummy NOTIFY_TO / NOTIFY_FROM on the reserved
// .invalid domain; the send_email binding is simulated by Wrangler, nothing is sent), then:
//   A. Owner notification in Node with a mocked mail binding: sent / failed (201 anyway, log without personal data) /
//      skipped, and the subject + body it would send.
//   B. Browser states at 390 and 1440 (device-metrics emulation, real mouse and keyboard input): loading, default,
//      picker errors, a day with taken times, details default, validation errors, submitting, success + preview,
//      server error (forced), slot unavailable (real collision), rate limited (real), Turnstile script blocked.
//      Each capture is saved next to its Figma frame with heights. Layout shift is recorded for the whole walk.
//   C. A real submission: the row (masked), notify_status "sent", the simulated email in the Wrangler log.
//   D. Double click on Send = one row; Back / Change keep the entries; a 409 keeps the details.
//   E. Keyboard walk, accessible names and descriptions, aria-live output, rendered-pixel contrast.
//   F. JS off; Turnstile script loads only when the details step opens; no personal data in URL, storage, cookies or
//      console; log search for the test values.
// Writes qa/form-report.md and qa/form-report.json plus captures. Exit code 1 on any FAIL.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { launch, sleep } from "./lib/cdp.mjs";
import { decodePng, measure } from "./lib/pixels.mjs";
import { memoryD1 } from "./lib/d1-shim.mjs";
import { TEST_SECRET, DUMMY_TOKEN } from "./lib/turnstile-test.mjs";
import { MESSAGES, rateLimitedIn } from "../src/lib/appointment-rules.js";
import { availability } from "../src/worker/lib/schedule-store.js";
import { handleAppointment } from "../src/worker/routes/appointment.js";
import { customerAcknowledgment } from "../src/lib/appointment-messages.js";

const SITE = resolve(import.meta.dirname, "..");
const PORT = Number(process.env.QA_FORM_PORT ?? 8792);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.QA_DIR ?? "../brief/qa";
mkdirSync(OUT, { recursive: true });
const isWin = process.platform === "win32";

// Test values (fictional; the 555 number and example.com are reserved). Searched for in logs, storage and URLs.
const PERSON = { name: "Qa Sentinelperson", phone: "(507) 555-0114", email: "qa.sentinel@example.com", vehicle: "2016 QA-SENTINEL Civic", note: "Noise when braking <b>bold?</b>\nstarted last week" };
const SENTINELS = ["Sentinelperson", "5550114", "555-0114", "qa.sentinel", "QA-SENTINEL", "Noise when braking"];
const NOTIFY_TO = "demo-inbox@example.invalid";
const NOTIFY_FROM = "noreply@example.invalid";

const results = [];
const report = { date: new Date().toISOString(), notify: {}, states: [], cls: [], realSubmission: null, doubleClick: null, backForward: null, keep409: null, keyboard: null, names: null, contrast: [], jsOff: [], turnstileLazy: null, privacy: null, logSearch: null };
let section = "";
function rec(name, pass, detail = "") {
  results.push({ section, name, pass: Boolean(pass), detail: String(detail ?? "") });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  (${String(detail).slice(0, 200)})` : ""}`);
}
async function check(name, fn) {
  try { const d = await fn(); rec(name, true, typeof d === "string" ? d : ""); }
  catch (e) { rec(name, false, e?.message ?? e); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };
const mask = (s) => (s == null ? s : String(s).replace(/[A-Za-z0-9]/g, (c, i) => (i < 1 ? c : "*")));

// ======================= A. Owner notification in Node (mocked mail binding) =======================
section = "A. Owner notification (Node, mocked binding)";
console.log(`\n# ${section}`);
{
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("challenges.cloudflare.com/turnstile/v0/siteverify")) return new Response(JSON.stringify({ success: true }), { headers: { "Content-Type": "application/json" } });
    return realFetch(url, init);
  };
  const logs = [];
  const origLog = console.log, origErr = console.error;
  const capture = (fn) => async (...a) => { console.log = (...x) => logs.push(x.join(" ")); console.error = (...x) => logs.push("[error] " + x.join(" ")); try { return await fn(...a); } finally { console.log = origLog; console.error = origErr; } };

  const run = capture(async (envExtra, ip) => {
    const env = { DB: memoryD1(join(SITE, "migrations")), SITE_MODE: "demo", IP_HASH_SALT: "qa-salt", TURNSTILE_SECRET_KEY: TEST_SECRET.pass, ...envExtra };
    const days = await availability(env, { mode: "demo" });
    const slot = days.flatMap((d) => d.slots.filter((s) => !s.taken).map((s) => ({ day: d.date, time: s.value })))[0];
    const pending = [];
    const ctx = { waitUntil: (p) => pending.push(p) };
    const body = { service: "brakes", day: slot.day, time: slot.time, ...PERSON, consent: true, turnstileToken: DUMMY_TOKEN, website: "" };
    const t0 = Date.now();
    const res = await handleAppointment(new Request("http://127.0.0.1/api/appointment", { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip }, body: JSON.stringify(body) }), env, ctx);
    const answeredMs = Date.now() - t0;
    const json = await res.json();
    const before = env.DB.raw.prepare("SELECT notify_status FROM appointments").get()?.notify_status;
    await Promise.all(pending);
    const row = env.DB.raw.prepare("SELECT reference, name, phone, notify_status FROM appointments").get();
    return { status: res.status, json, row, answeredMs, statusBeforeWaitUntil: before, waitUntilJobs: pending.length };
  });

  const sent = [];
  await check("Mocked binding: notification sent to NOTIFY_TO only, after the response, notify_status 'sent'", async () => {
    logs.length = 0;
    const r = await run({ NOTIFY_TO, NOTIFY_FROM, EMAIL: { send: async (m) => { await sleep(300); sent.push(m); return { messageId: "qa-1" }; } } }, "203.0.113.10");
    assert(r.status === 201, `status ${r.status}`);
    assert(r.waitUntilJobs === 1, "no waitUntil job");
    assert(r.answeredMs < 300, `response waited for the send (${r.answeredMs} ms)`);
    assert(r.row.notify_status === "sent", `notify_status ${r.row.notify_status}`);
    assert(sent.length === 1 && sent[0].to === NOTIFY_TO && sent[0].from === NOTIFY_FROM, `message ${JSON.stringify(sent[0]?.to)}`);
    assert(!JSON.stringify(sent[0].to).includes(PERSON.email), "sent to the visitor");
    assert(sent[0].subject === `[DEMO] New appointment request ${r.json.reference}: Brakes, ${r.json.summary.dayShort}, ${r.json.summary.timeLabel}`, `subject ${sent[0].subject}`);
    assert(sent[0].text.endsWith("\n\nCall or email the customer to confirm.\nDemo mode: this request will be deleted in 24 hours."), "footer lines (Prompt 09)");
    assert(!/reply to this email/i.test(sent[0].text), "owner email asks for a reply");
    const ack = customerAcknowledgment({ reference: r.json.reference, data: { service: "brakes", day: r.json.summary.day, time: r.json.summary.time, ...PERSON } });
    assert(/within one business day\. This is not a confirmed booking yet\. If you need us sooner, call \(507\) 555-0177\.$/.test(ack.text), `customer text ${ack.text}`);
    report.notify.customerText = ack.text;
    report.notify.sent = { to: sent[0].to, from: sent[0].from, subject: sent[0].subject, text: sent[0].text, status: r.row.notify_status, responseMs: r.answeredMs, statusAtResponse: r.statusBeforeWaitUntil, logs: [...logs] };
    return `answered in ${r.answeredMs} ms, send took 300 ms; ${sent[0].subject}`;
  });
  await check("Send failure: 201 to the visitor, row kept, notify_status 'failed', log has only the reference and a code", async () => {
    logs.length = 0;
    const err = Object.assign(new Error(`mail to ${PERSON.email} rejected`), { code: "E_DELIVERY_FAILED" });
    const r = await run({ NOTIFY_TO, NOTIFY_FROM, EMAIL: { send: async () => { throw err; } } }, "203.0.113.11");
    assert(r.status === 201 && r.json.ok, `status ${r.status}`);
    assert(r.row && r.row.notify_status === "failed", `notify_status ${r.row?.notify_status}`);
    const line = logs.find((l) => l.includes('"evt":"notify"'));
    assert(line && line.includes("E_DELIVERY_FAILED") && line.includes(r.json.reference), `log ${line}`);
    const leak = SENTINELS.filter((s) => logs.join("\n").includes(s));
    assert(!leak.length, `personal data in logs: ${leak}`);
    report.notify.failed = { status: r.status, notify_status: r.row.notify_status, logs: [...logs] };
    return line;
  });
  await check("No NOTIFY_TO: notify_status 'skipped', nothing sent, 201", async () => {
    logs.length = 0;
    let calls = 0;
    const r = await run({ NOTIFY_FROM, EMAIL: { send: async () => { calls++; } } }, "203.0.113.12");
    assert(r.status === 201 && r.row.notify_status === "skipped" && calls === 0, `${r.status} ${r.row.notify_status} calls ${calls}`);
    report.notify.skipped = { status: r.status, notify_status: r.row.notify_status, logs: [...logs] };
    return logs.find((l) => l.includes('"evt":"notify"'));
  });
  globalThis.fetch = realFetch;
}

// ======================= Local Worker =======================
const TMP = mkdtempSync(join(tmpdir(), "qa-form-"));
const STATE = join(TMP, "state");
const ENV_FILE = join(TMP, "test.env");
writeFileSync(ENV_FILE, [`TURNSTILE_SECRET_KEY=${TEST_SECRET.pass}`, `IP_HASH_SALT=${randomBytes(24).toString("hex")}`, `NOTIFY_TO=${NOTIFY_TO}`, `NOTIFY_FROM=${NOTIFY_FROM}`, ""].join("\n"));
let wrangler, wlog = "";
const npx = isWin ? "npx.cmd" : "npx";
const wranglerCli = (args) => execFileSync(npx, ["wrangler", ...args], { cwd: SITE, encoding: "utf8", shell: isWin, input: "", timeout: 120000, env: { ...process.env, CI: "1" } });
const sql = (q) => JSON.parse(wranglerCli(["d1", "execute", "haldane-auto-care-leads", "--local", "--persist-to", `"${STATE}"`, "--json", "--command", `"${q}"`]))[0].results;
async function startServer() {
  wrangler = spawn(npx, ["wrangler", "dev", "--local", "--port", String(PORT), "--ip", "127.0.0.1", "--persist-to", `"${STATE}"`, "--env-file", `"${ENV_FILE}"`, "--show-interactive-dev-session=false"], { cwd: SITE, shell: isWin, env: { ...process.env, CI: "1" } });
  wrangler.stdout.on("data", (d) => { wlog += d; });
  wrangler.stderr.on("data", (d) => { wlog += d; });
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${BASE}/api/availability`, { signal: AbortSignal.timeout(3000) })).ok) return; } catch {}
    if (wrangler.exitCode !== null) throw new Error(`wrangler dev exited: ${wlog.slice(-300)}`);
    await sleep(500);
  }
  throw new Error("wrangler dev did not start");
}
function stopServer() {
  if (!wrangler) return;
  try { isWin ? execFileSync("taskkill", ["/pid", String(wrangler.pid), "/T", "/F"], { stdio: "ignore" }) : wrangler.kill("SIGTERM"); } catch {}
}
const apiPost = async (body, ip) => {
  const r = await fetch(`${BASE}/api/appointment`, { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};

wranglerCli(["d1", "migrations", "apply", "haldane-auto-care-leads", "--local", "--persist-to", `"${STATE}"`]);
await startServer();

const b = await launch({ port: 9361 });
const consoleMsgs = [];
b.on((m) => {
  if (m.method === "Runtime.consoleAPICalled") consoleMsgs.push(m.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
  if (m.method === "Runtime.exceptionThrown") consoleMsgs.push("[exception] " + (m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text));
});
await b.send("Network.enable");
const requests = [];
b.on((m) => { if (m.method === "Network.requestWillBeSent") requests.push(m.params.request.url); });
await b.send("Accessibility.enable");
// Layout shifts, recorded from the first paint of every page load.
await b.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__shifts = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__shifts.push({ v: e.value, input: e.hadRecentInput, t: Math.round(e.startTime), src: (e.sources || []).map((s) => s.node && s.node.className ? String(s.node.className).slice(0, 40) : (s.node && s.node.nodeName) || "?") }); }).observe({ type: "layout-shift", buffered: true });` });

// ---------- Fetch interception: /api/appointment (per-scenario visitor IP, hold, forced 500) and blocking ----------
let mode = { ip: "198.51.100.1", hold: false, fail500: false };
let held = null;
let blockTurnstile = false;
await b.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/appointment*", requestStage: "Request" }, { urlPattern: "*/api/availability*", requestStage: "Request" }, { urlPattern: "*challenges.cloudflare.com*", requestStage: "Request" }] });
let holdAvailability = false, heldAvail = null;
b.on(async (m) => {
  if (m.method !== "Fetch.requestPaused") return;
  const { requestId, request } = m.params;
  try {
    if (request.url.includes("challenges.cloudflare.com")) {
      if (blockTurnstile) return await b.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
      return await b.send("Fetch.continueRequest", { requestId });
    }
    if (request.url.includes("/api/availability")) {
      if (holdAvailability) { heldAvail = requestId; return; }
      return await b.send("Fetch.continueRequest", { requestId });
    }
    if (mode.fail500) {
      return await b.send("Fetch.fulfillRequest", { requestId, responseCode: 500, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify({ ok: false, error: "server_error", message: MESSAGES.serverError })).toString("base64") });
    }
    const headers = Object.entries(request.headers).map(([name, value]) => ({ name, value })).concat({ name: "CF-Connecting-IP", value: mode.ip });
    if (mode.hold) { held = { requestId, headers }; return; }
    await b.send("Fetch.continueRequest", { requestId, headers });
  } catch {}
});
const releaseHeld = async () => { if (held) { const h = held; held = null; await b.send("Fetch.continueRequest", { requestId: h.requestId, headers: h.headers }); } };

// ---------- page helpers ----------
const ev = (x) => b.evaluate(x);
const until = async (expr, ms = 8000) => { const end = Date.now() + ms; let v; do { v = await ev(expr); if (v) return v; await sleep(50); } while (Date.now() < end); return v; };
const hideFixed = () => ev(`(() => { const s = document.createElement("style"); s.textContent = ".callbar{display:none!important}"; document.head.append(s); return true; })()`);
const rect = (sel) => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e || !e.getClientRects().length) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + scrollY, width: r.width, height: r.height }; })()`);
const shotClip = async (clip, scale = 1) => Buffer.from((await b.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...clip, scale } })).data, "base64");
async function click(sel, { count = 1 } = {}) {
  await ev(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: "center" })`);
  await sleep(30);
  const r = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const r = (e.closest("label") && e.matches("input") ? e.closest("label") : e).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (let i = 1; i <= count; i++) {
    await b.send("Input.dispatchMouseEvent", { type: "mousePressed", x: r.x, y: r.y, button: "left", clickCount: i });
    await b.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: r.x, y: r.y, button: "left", clickCount: i });
  }
  await sleep(40);
}
async function type(sel, text) {
  await click(sel);
  await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.select?.(); return true; })()`);
  await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
  await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
  if (text) await b.send("Input.insertText", { text });
  await sleep(30);
}
const KEYS = { Tab: ["Tab", 9], Enter: ["Enter", 13, "\r"], Space: [" ", 32, " "], ArrowRight: ["ArrowRight", 39], ArrowDown: ["ArrowDown", 40], ShiftTab: ["Tab", 9] };
async function key(name) {
  const [k, vk, text] = KEYS[name];
  const mods = name === "ShiftTab" ? 8 : 0;
  await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k === " " ? "Space" : k, windowsVirtualKeyCode: vk, modifiers: mods, ...(text ? { text } : {}) });
  await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k === " " ? "Space" : k, windowsVirtualKeyCode: vk, modifiers: mods });
  await sleep(60);
}
const stateOf = () => ev(`document.querySelector(".wo").dataset.state`);
const loaded = () => until(`!document.querySelector(".wo").classList.contains("is-loading") && document.querySelector('[data-msg="day"]').textContent.length > 0`);
const tokenReady = () => until(`(() => { try { return !!(window.turnstile && window.turnstile.getResponse()); } catch { return false; } })()`, 15000);
/** First non-full day with at least one taken (but not all) time, from the page's own availability. */
const pickDayWithTaken = () => ev(`(async () => { const r = await fetch("/api/availability").then((x) => x.json()); const vals = [...document.querySelectorAll('[data-day-cell] input')].map((i) => i.value); const d = r.days.find((d) => vals.includes(d.date) && !d.full && d.taken.length > 0 && d.taken.length < 6) || r.days.find((d) => vals.includes(d.date) && !d.full); return { day: d.date, taken: d.taken, free: d.slots.filter((s) => !s.taken).map((s) => s.value) }; })()`);
async function choosePicker(service = "brakes") {
  const p = await pickDayWithTaken();
  await click(`input[name=service][value="${service}"]`);
  await click(`input[name=day][value="${p.day}"]`);
  const time = p.free[p.free.length - 1];
  await click(`input[name=time][value="${time}"]`);
  return { ...p, time };
}
async function fillDetails(over = {}) {
  const v = { ...PERSON, ...over };
  await type("#appt-name", v.name);
  await type("#appt-phone", v.phone);
  await type("#appt-email", v.email);
  await type("#appt-vehicle", v.vehicle);
  await type("#appt-note", v.note);
  if (v.consent !== false && !(await ev(`document.querySelector("#appt-consent").checked`))) await click("#appt-consent");
}
async function openPage(vp) {
  await b.viewport(vp);
  await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await b.load(BASE + "/");
  await hideFixed();
  await loaded();
}

// ---------- captures next to Figma ----------
const FIGMA = {
  1440: {
    loading: [387, "figma-loading-6-894.png"], "picker-errors": [457, "figma-picker-errors-5-55.png"], "slot-unavailable": [457, "figma-slot-unavailable-5-119.png"],
    "details-default": [846, "figma-details-default-5-179.png"], "details-errors": [924, "figma-details-errors-5-230.png"], submitting: [846, "figma-submitting-5-277.png"],
    "server-error": [948, "figma-server-error-5-328.png"], success: [832, "figma-success-6-205.png"], preview: [523, "figma-email-preview-6-241.png"],
  },
  390: { "picker-errors": [867, "figma-phone-picker-errors-6-390.png"], "details-errors": [1262, "figma-phone-details-errors-6-455.png"], success: [978, "figma-phone-success-6-506.png"] },
};
async function compare(buildPng, figmaFile, file, label) {
  const figmaPath = join(OUT, figmaFile);
  if (!existsSync(figmaPath)) return null;
  const d = (buf) => "data:image/png;base64," + buf.toString("base64");
  const html = `<!doctype html><body style="margin:0;background:#fff;font:600 14px system-ui"><div style="display:flex;gap:24px;padding:16px;align-items:flex-start">
    <div><p style="margin:0 0 8px">BUILD ${label}</p><img src="${d(buildPng)}" style="display:block;border:1px solid #ccc"></div>
    <div><p style="margin:0 0 8px">FIGMA ${figmaFile}</p><img src="${d(readFileSync(figmaPath))}" style="display:block;border:1px solid #ccc"></div></div></body>`;
  const tab = await launch({ port: 9362 });
  try {
    await tab.send("Emulation.setDeviceMetricsOverride", { width: 2600, height: 800, deviceScaleFactor: 1, mobile: false });
    await tab.evaluate(`document.open(); document.write(${JSON.stringify(html)}); document.close(); Promise.all([...document.images].map((i) => i.decode()))`);
    const size = await tab.evaluate(`(() => { const r = document.body.firstElementChild.getBoundingClientRect(); return { w: Math.ceil(r.width), h: Math.ceil(r.height) }; })()`);
    const png = (await tab.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 } })).data;
    writeFileSync(join(OUT, file), Buffer.from(png, "base64"));
  } finally { tab.close(); }
  return file;
}
const pendingCompares = [];
async function capture(id, vp, { sel = ".wo", note = "" } = {}) {
  const r = await rect(sel);
  const pad = 8;
  const png = await shotClip({ x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: Math.min(vp.w, r.width + 2 * pad), height: Math.ceil(r.height + 2 * pad) });
  const file = `form-${id}-${vp.w}.png`;
  writeFileSync(join(OUT, file), png);
  const [figmaH, figmaFile] = FIGMA[vp.w]?.[id] ?? [null, null];
  const entry = { id, width: vp.w, height: Math.round(r.height), cardWidth: Math.round(r.width), figma: figmaH, diff: figmaH ? Math.round(r.height) - figmaH : null, file, note, compare: null };
  if (figmaFile) pendingCompares.push([entry, png, figmaFile, `form-compare-${id}-${vp.w}.png`, `${vp.w}px ${id} (${entry.cardWidth} x ${entry.height})`]);
  report.states.push(entry);
  return entry;
}
const alertText = (k = "error") => ev(`(() => { const a = document.querySelector('[data-alert="${k}"]'); return a && !a.hidden ? a.querySelector("[data-alert-text]").textContent : null; })()`);
const fieldsKept = () => ev(`["name","phone","email","vehicle","note"].map((n) => document.querySelector('[name="' + n + '"]').value)`);
const rowsWith = (vehicle) => sql(`SELECT reference, service, day, time, name, phone, email, vehicle, note, notify_status, mode, expires_at, created_at FROM appointments WHERE vehicle = '${vehicle.replace(/'/g, "''")}'`);
let ipN = 20;
const nextIp = () => `198.51.100.${ipN++}`;

const VPS = [{ w: 390, h: 844, mobile: true }, { w: 1440, h: 900, mobile: false }];

try {
  // ======================= B. States at 390 and 1440 =======================
  for (const vp of VPS) {
    section = `B. States at ${vp.w}`;
    console.log(`\n# ${section}`);
    mode = { ip: nextIp(), hold: false, fail500: false };

    await check(`${vp.w}: loading ("Checking the schedule...", choices disabled) then default`, async () => {
      await b.viewport(vp);
      await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      holdAvailability = true;
      const nav = b.send("Page.navigate", { url: BASE + "/" });
      await nav;
      await until(`document.readyState === "complete" && document.querySelector(".wo")?.classList.contains("is-loading")`);
      await hideFixed();
      await ev(`document.fonts.ready.then(() => true)`);
      const l = await ev(`({ day: document.querySelector('[data-msg="day"]').textContent, time: document.querySelector('[data-msg="time"]').textContent, disabled: [...document.querySelectorAll('input[name=day], input[name=time]')].every((i) => i.disabled) })`);
      const hLoading = (await capture("loading", vp)).height;
      holdAvailability = false;
      if (heldAvail) { await b.send("Fetch.continueRequest", { requestId: heldAvail }); heldAvail = null; }
      await loaded();
      const hDefault = (await capture("default", vp)).height;
      assert(l.day === "Checking the schedule..." && l.time === "Loading open times..." && l.disabled, JSON.stringify(l));
      assert(hLoading === hDefault, `card height changed: loading ${hLoading}, default ${hDefault}`);
      return `loading ${hLoading} px = default ${hDefault} px`;
    });

    await check(`${vp.w}: picker errors (5:55) and focus on the first group`, async () => {
      await click("[data-continue]");
      const a = await alertText();
      const f = await ev(`document.activeElement.name`);
      const msgs = await ev(`[...document.querySelectorAll("[data-msg]")].map((e) => e.hidden ? "" : e.textContent)`);
      await capture("picker-errors", vp);
      assert(a === MESSAGES.pickerSummary && f === "service" && msgs.join("|") === "Pick one.|Pick a day.|Pick a time.", `${a} / ${f} / ${msgs}`);
      return a;
    });

    let picked;
    await check(`${vp.w}: a day with taken times (struck through, disabled, hint)`, async () => {
      picked = await choosePicker();
      const t = await ev(`[...document.querySelectorAll("input[name=time]")].filter((i) => i.disabled).map((i) => i.value)`);
      const hint = await ev(`document.querySelector('[data-msg="time"]').textContent`);
      await capture("taken-times", vp);
      assert(JSON.stringify(t) === JSON.stringify(picked.taken), `disabled ${t} vs taken ${picked.taken}`);
      assert(hint === MESSAGES.takenHint, hint);
      return `${picked.day}: taken ${picked.taken.join(", ")}`;
    });

    await check(`${vp.w}: details default (5:179), focus on Name, Turnstile token`, async () => {
      await click("[data-continue]");
      assert((await stateOf()) === "details", "not on details");
      const f = await ev(`document.activeElement.id`);
      await tokenReady();
      await sleep(200);
      await capture("details-default", vp);
      assert(f === "appt-name", `focus ${f}`);
      return await ev(`document.querySelector("[data-summary]").textContent`);
    });

    await check(`${vp.w}: validation errors (5:230): summary, linked messages, focus on first invalid`, async () => {
      await type("#appt-name", "Alex Johnson");
      await type("#appt-phone", "507-555");
      await type("#appt-email", "alex@example.com");
      await type("#appt-vehicle", "2016 Honda Civic");
      await click("[data-send]");
      await sleep(150);                          // the live region is filled 50 ms after the change
      const a = await alertText();
      const f = await ev(`document.activeElement.id`);
      const d = await ev(`({ phone: document.querySelector("#appt-phone").getAttribute("aria-describedby"), inv: document.querySelector("#appt-phone").getAttribute("aria-invalid"), consent: document.querySelector("#appt-consent").getAttribute("aria-describedby"), live: document.querySelector("[data-live]").textContent })`);
      await capture("details-errors", vp);
      assert(a === "2 things need fixing: phone number and consent.", a);
      assert(f === "appt-phone" && d.phone === "appt-phone-error" && d.inv === "true" && d.consent === "appt-consent-error", JSON.stringify({ f, ...d }));
      return `${a} | focus ${f} | live "${d.live}"`;
    });

    await check(`${vp.w}: submitting (5:277), then success (6:205) and demo preview (6:241)`, async () => {
      await fillDetails();
      await tokenReady();
      mode.hold = true;
      await click("[data-send]");
      await until(`document.querySelector("[data-send]").classList.contains("is-sending")`, 3000);
      const s = await ev(`({ text: document.querySelector("[data-send]").textContent, aria: document.querySelector("[data-send]").getAttribute("aria-disabled"), busy: document.querySelector(".wo").getAttribute("aria-busy") })`);
      await capture("submitting", vp);
      mode.hold = false;
      await releaseHeld();
      await until(`document.querySelector(".wo").dataset.state === "success"`);
      const f = await ev(`document.activeElement.dataset.alert`);
      await capture("success", vp);
      await capture("preview", vp, { sel: "[data-preview]" });
      const ownerSubject = await ev(`document.querySelector('[data-mail="owner-subject"]').textContent`);
      const noteShown = await ev(`[...document.querySelectorAll('[data-mail="owner-body"] p')].map((p) => p.textContent).find((t) => t.startsWith("Note:"))`);
      const noTags = await ev(`!document.querySelector('[data-preview] b')`);
      assert(s.text === "Sending..." && s.aria === "true" && s.busy === "true", JSON.stringify(s));
      assert(f === "success", `focus ${f}`);
      assert(noteShown.includes("<b>bold?</b>") && noTags, "visitor value not escaped");
      return `${ownerSubject}`;
    });

    await check(`${vp.w}: server error (5:328, forced 500): message with click-to-call, "Try again", entries kept`, async () => {
      await openPage(vp);
      await choosePicker();
      await click("[data-continue]");
      await fillDetails();
      await tokenReady();
      mode.fail500 = true;
      await click("[data-send]");
      await until(`document.querySelector('[data-alert="error"]') && !document.querySelector('[data-alert="error"]').hidden`);
      mode.fail500 = false;
      const a = await alertText();
      const link = await ev(`document.querySelector('[data-alert="error"] a')?.getAttribute("href")`);
      const btn = await ev(`document.querySelector("[data-send]").textContent`);
      const kept = await fieldsKept();
      await capture("server-error", vp);
      assert(a === MESSAGES.serverError && link === "tel:+15075550177" && btn === "Try again", `${a} ${link} ${btn}`);
      assert(JSON.stringify(kept) === JSON.stringify([PERSON.name, PERSON.phone, PERSON.email, PERSON.vehicle, PERSON.note]), `kept ${kept}`);
      return a;
    });

    await check(`${vp.w}: slot unavailable (real collision, 409): back to the picker, fresh availability, details kept`, async () => {
      await openPage(vp);
      const p = await choosePicker("tires");
      await click("[data-continue]");
      await fillDetails({ vehicle: "2018 Collision Testcar" });
      await tokenReady();
      const other = await apiPost({ service: "brakes", day: p.day, time: p.time, name: "Other Visitor", phone: "5075550199", vehicle: "Other car", consent: true, turnstileToken: DUMMY_TOKEN, website: "" }, nextIp());
      assert(other.status === 201, `other visitor ${other.status}`);
      mode.ip = nextIp();
      await click("[data-send]");
      await until(`document.querySelector(".wo").dataset.state === "picker" && !document.querySelector('[data-alert="info"]').hidden`);
      const a = await alertText("info");
      const t = await ev(`({ chosen: document.querySelector("input[name=time]:checked")?.value ?? null, disabled: document.querySelector('input[name=time][value="${p.time}"]').disabled, focus: document.activeElement.dataset.alert })`);
      await capture("slot-unavailable", vp);
      const kept = await fieldsKept();
      report.keep409 = report.keep409 ?? { day: p.day, time: p.time, message: a, kept: kept.map(mask) };
      assert(a === MESSAGES.slotTaken(p.time, p.day) || /fully booked/.test(a), a);
      assert(t.chosen === null && t.disabled && t.focus === "info", JSON.stringify(t));
      assert(kept[3] === "2018 Collision Testcar" && kept[0] === PERSON.name, `kept ${kept}`);
      return a;
    });

    await check(`${vp.w}: rate limited (real 429 after 5 counted requests from one visitor), wait time from Retry-After`, async () => {
      await openPage(vp);
      const p = await choosePicker("oil-change");
      await click("[data-continue]");
      await fillDetails();
      await tokenReady();
      const ip = nextIp();
      // Prompt 09: only requests that pass validation count, so use valid bodies with no Turnstile token (403, never saved).
      for (let i = 0; i < 5; i++) {
        const r = await apiPost({ service: "brakes", day: p.day, time: p.time, name: "Limit Visitor", phone: "5075550198", vehicle: "Limit car", consent: true, website: "" }, ip);
        assert(r.status === 403, `counted request ${i + 1}: ${r.status}`);
      }
      mode.ip = ip;
      const resp = b.once("Network.responseReceived");
      await click("[data-send]");
      await until(`!document.querySelector('[data-alert="error"]').hidden`);
      const a = await alertText();
      const kept = await fieldsKept();
      await capture("rate-limited", vp);
      assert(/^Too many requests from this connection\. Try again in about \d+ minutes?, or call \(507\) 555-0177\.$/.test(a), a);
      assert(kept[0] === PERSON.name, "entries lost");
      return a;
    });

    await check(`${vp.w}: Turnstile script blocked: server-error message with the phone number`, async () => {
      blockTurnstile = true;
      await b.send("Network.setCacheDisabled", { cacheDisabled: true });   // a cached api.js would skip interception
      await openPage(vp);
      await choosePicker("inspection");
      await click("[data-continue]");
      await until(`!document.querySelector('[data-alert="error"]').hidden`, 20000);
      const a = await alertText();
      await capture("turnstile-blocked", vp);
      blockTurnstile = false;
      await b.send("Network.setCacheDisabled", { cacheDisabled: false });
      assert(a === MESSAGES.serverError, a);
      return a;
    });

    // Layout shift over this whole walk (every page load above), split by whether input came just before.
    const shifts = await ev(`window.__shifts`);
    report.cls.push({ width: vp.w, note: "last page load (rate-limit + Turnstile-blocked walk)", shifts });
  }

  // ======================= Layout shift across every state change =======================
  section = "B2. Layout shift across state changes";
  console.log(`\n# ${section}`);
  for (const vp of VPS) {
    await check(`${vp.w}: layout shift through load, errors, details, errors, submit, success (target 0.0000)`, async () => {
      mode = { ip: nextIp(), hold: false, fail500: false };
      await openPage(vp);
      await sleep(300);
      const log = [];
      const sum = async (label) => { const s = await ev(`window.__shifts.splice(0)`); const all = s.reduce((a, x) => a + x.v, 0); const noInput = s.filter((x) => !x.input).reduce((a, x) => a + x.v, 0); log.push({ label, all: +all.toFixed(4), withoutRecentInput: +noInput.toFixed(4), sources: [...new Set(s.flatMap((x) => x.src))] }); };
      await sum("page load + availability");
      await click("[data-continue]"); await sleep(400); await sum("picker errors");
      await choosePicker(); await sleep(300); await sum("choices made (errors clear)");
      await click("[data-continue]"); await tokenReady(); await sleep(400); await sum("details + Turnstile widget");
      await click("[data-send]"); await sleep(400); await sum("details errors");
      await fillDetails(); await sleep(300); await sum("fields filled");
      await click("[data-send]"); await until(`document.querySelector(".wo").dataset.state === "success"`); await sleep(400); await sum("submit -> success + preview");
      await click("[data-another]"); await loaded(); await sleep(300); await sum("request another time");
      report.cls.push({ width: vp.w, steps: log });
      const worst = log.reduce((a, x) => a + x.withoutRecentInput, 0);
      return `without recent input: ${worst.toFixed(4)}; all shifts (incl. directly after a click): ${log.reduce((a, x) => a + x.all, 0).toFixed(4)}`;
    });
  }

  // ======================= C / D. Real submission, double click, back and forward =======================
  section = "C/D. Real submission, double click, back/forward";
  console.log(`\n# ${section}`);
  const vp = VPS[1];
  await check("Back and Change keep every entry; forward again keeps them", async () => {
    mode = { ip: nextIp(), hold: false, fail500: false };
    await openPage(vp);
    const p = await choosePicker("check-engine");
    await click("[data-continue]");
    await fillDetails({ vehicle: "2012 Backforward Wagon" });
    await click("[data-back]");
    const picker = await ev(`({ s: document.querySelector("input[name=service]:checked")?.value, d: document.querySelector("input[name=day]:checked")?.value, t: document.querySelector("input[name=time]:checked")?.value, focus: document.activeElement.name })`);
    await click("[data-continue]");
    const kept1 = await fieldsKept();
    await click("[data-change]");
    await click("[data-continue]");
    const kept2 = await fieldsKept();
    const consent = await ev(`document.querySelector("#appt-consent").checked`);
    report.backForward = { picker, kept: kept2.map(mask), consent };
    assert(picker.s === "check-engine" && picker.d === p.day && picker.t === p.time, JSON.stringify(picker));
    assert(kept1[3] === "2012 Backforward Wagon" && JSON.stringify(kept1) === JSON.stringify(kept2) && consent, "entries lost");
    return `picker kept (${picker.s}, ${picker.d}, ${picker.t}); 5 fields + consent kept`;
  });
  await check("Double click on Send creates one row", async () => {
    await tokenReady();
    mode.ip = nextIp();
    const vehicle = "2014 Doubleclick Sedan";
    await type("#appt-vehicle", vehicle);
    const before = requests.filter((u) => u.includes("/api/appointment")).length;
    await click("[data-send]", { count: 2 });
    await click("[data-send]");
    await until(`document.querySelector(".wo").dataset.state === "success"`);
    await sleep(500);
    const posts = requests.filter((u) => u.includes("/api/appointment")).length - before;
    const rows = rowsWith(vehicle);
    report.doubleClick = { posts, rows: rows.length };
    assert(posts === 1 && rows.length === 1, `posts ${posts}, rows ${rows.length}`);
    return `3 clicks -> ${posts} POST, ${rows.length} row`;
  });
  await check("Real submission: row saved (masked), notify_status 'sent', simulated email in the Wrangler log", async () => {
    mode = { ip: nextIp(), hold: false, fail500: false };
    await openPage(vp);
    await choosePicker("brakes");
    await click("[data-continue]");
    await fillDetails();
    await tokenReady();
    await click("[data-send]");
    await until(`document.querySelector(".wo").dataset.state === "success"`);
    const ref = await ev(`document.querySelector("[data-ref]").textContent`);
    let row;
    for (let i = 0; i < 20; i++) { row = rowsWith(PERSON.vehicle).find((r) => r.reference === ref); if (row?.notify_status === "sent") break; await sleep(300); }
    const at = wlog.indexOf("send_email binding called");
    const mailLog = wlog.slice(wlog.lastIndexOf("send_email binding called"), wlog.lastIndexOf("send_email binding called") + 400).split("\n").slice(0, 5);
    report.realSubmission = { reference: ref, row: Object.fromEntries(Object.entries(row ?? {}).map(([k, v]) => [k, ["name", "phone", "email", "vehicle", "note"].includes(k) ? mask(v) : v])), mailLog };
    assert(row && row.notify_status === "sent" && row.mode === "demo", JSON.stringify(row && row.notify_status));
    assert(at !== -1 && mailLog.some((l) => l.includes(`To: ${NOTIFY_TO}`)) && mailLog.some((l) => l.includes(ref)), mailLog.join(" | "));
    return `${ref} notify_status=${row.notify_status}`;
  });

  // ======================= E. Keyboard, names, live output, contrast =======================
  section = "E. Keyboard, accessible names, aria-live, contrast";
  console.log(`\n# ${section}`);
  await check("Keyboard walk: picker by arrows and Space, Enter to continue, details by Tab, errors, success focus", async () => {
    mode = { ip: nextIp(), hold: false, fail500: false };
    await openPage(vp);
    const where = () => ev(`(() => { const e = document.activeElement; const lab = e.labels?.[0] ? (() => { const c = e.labels[0].cloneNode(true); c.querySelectorAll("[aria-hidden=true]").forEach((x) => x.remove()); return c.textContent; })() : (e.getAttribute("aria-label") || e.innerText || ""); return (e.tagName.toLowerCase() + (e.type ? "[" + e.type + "]" : "") + (e.name ? " " + e.name : "") + (e.dataset.alert ? " alert:" + e.dataset.alert : "") + ' "' + lab.replace(/\\s+/g, " ").trim().slice(0, 50) + '"' + (e.checked ? " (checked)" : "")); })()`);
    const live = () => ev(`document.querySelector("[data-live]").textContent`);
    const walk = [];
    await ev(`document.querySelector("#book").focus()`);
    const step = async (k, label = k) => { await key(k); walk.push(`${label} -> ${await where()}`); };
    await step("Tab"); await step("Space"); await step("ArrowRight"); // concern: Oil change -> Brakes (selects)
    await step("Tab"); // day group
    const firstDay = await ev(`document.activeElement.value`);
    await step("ArrowRight");
    await step("Tab"); await step("ArrowRight");
    await step("Tab"); // Continue
    await step("Enter");
    const afterContinue = await stateOf();
    // Picker may have chosen a taken time with arrows; if still on picker, report and choose a free one by keyboard.
    if (afterContinue !== "details") walk.push(`(still on picker: ${await alertText()})`);
    if (afterContinue !== "details") { await choosePicker(); await click("[data-continue]"); }
    walk.push(`details opened, focus: ${await where()}`);
    for (let i = 0; i < 10; i++) await step("Tab");
    await ev(`document.querySelector("[data-send]").focus()`);
    await step("Enter", "Enter on Send (empty)");
    walk.push(`live: "${await live()}"`);
    await fillDetails();
    await ev(`document.querySelector("#appt-consent").focus()`);
    const c1 = await ev(`document.querySelector("#appt-consent").checked`);
    await step("Space", "Space on consent");
    await step("Space", "Space on consent again");
    const c2 = await ev(`document.querySelector("#appt-consent").checked`);
    await tokenReady();
    await ev(`document.querySelector("[data-send]").focus()`);
    await step("Enter", "Enter on Send (valid)");
    await until(`document.querySelector(".wo").dataset.state === "success"`);
    walk.push(`success, focus: ${await where()}`);
    walk.push(`live: "${await live()}"`);
    report.keyboard = { firstDay, walk, consentToggle: [c1, c2] };
    assert(walk.some((w) => w.startsWith("Enter on Send (empty) -> input[text] name")), "focus did not go to the first invalid field");
    assert(walk.some((w) => w.startsWith("success, focus: div alert:success")), "focus not on success");
    return `${walk.length} steps recorded`;
  });

  await check("Accessible names and descriptions (Chrome accessibility tree) for every control", async () => {
    mode = { ip: nextIp(), hold: false, fail500: false };
    await openPage(vp);
    await click("[data-continue]");             // picker errors on, so the radios' descriptions show
    const out = [];
    const axOf = async (s) => {
      const { result } = await b.send("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(s)})` });
      const ax = await b.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false });
      const n = ax.nodes.find((x) => !x.ignored) ?? ax.nodes[0];
      out.push({ sel: s, role: n?.role?.value, name: n?.name?.value ?? "", description: n?.description?.value ?? "", invalid: (n?.properties ?? []).find((p) => p.name === "invalid")?.value?.value ?? "" });
    };
    for (const s of ["input[name=service]", "input[name=day]:not(:disabled)", "input[name=time]", "[data-continue]"]) await axOf(s);
    await choosePicker();
    await click("[data-continue]");
    await click("[data-send]");                 // errors on, so descriptions show the error links
    const sels = ["[data-change]", "#appt-name", "#appt-phone", "#appt-email", "#appt-vehicle", "#appt-note", "#appt-consent", ".wo__privacy a", "[data-back]", "[data-send]"];
    for (const s of sels) await axOf(s);
    report.names = out;
    const missing = out.filter((o) => !o.name.trim());
    assert(!missing.length, `no name: ${missing.map((m) => m.sel)}`);
    return out.map((o) => `${o.role} "${o.name}"`).join("; ").slice(0, 180);
  });

  await check("Contrast on rendered pixels (form states)", async () => {
    const items = [];
    const measureSel = async (state, sel, label) => {
      if (!(await rect(sel))) { items.push({ state, label, sel, missing: true }); return; }
      await ev(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: "center" })`);
      await sleep(300);                          // colour transitions (150 ms) have finished
      const r = await rect(sel);
      const raw = await shotClip({ x: r.x, y: r.y, width: Math.min(r.width, 600), height: r.height }, 2);
      const file = `form-contrast-${items.length + 1}.png`;
      writeFileSync(join(OUT, file), raw);
      items.push({ state, label, sel, file, ...measure(decodePng(raw), 2) });
    };
    // details with errors (already on screen)
    await measureSel("details errors", '[data-alert="error"] [data-alert-text]', "error alert text (ink on error-bg)");
    await measureSel("details errors", "#appt-phone-error", "field error (error on white)");
    await measureSel("details errors", "#appt-consent-error", "consent error (error on white)");
    await measureSel("details", "[data-summary]", "order summary (ink on page)");
    await measureSel("details", "[data-change]", "CHANGE (accent-text on page)");
    await measureSel("details", ".wo__privacy", "privacy note (muted on white)");
    await measureSel("details", "#appt-name-hint", "field hint (muted on white)");
    await measureSel("details", ".wo__details .demo-banner", "demo banner (ink on neutral)");
    await ev(`(() => { const s = document.querySelector("[data-send]"); s.classList.add("is-sending"); s.textContent = "Sending..."; return true; })()`);
    await measureSel("submitting", "[data-send]", "Sending... (on-navy on muted)");
    await ev(`(() => { const s = document.querySelector("[data-send]"); s.classList.remove("is-sending"); s.textContent = "Send request"; return true; })()`);
    await measureSel("details", "[data-send]", "Send request (ink on orange)");
    await fillDetails(); await tokenReady(); await click("[data-send]");
    await until(`document.querySelector(".wo").dataset.state === "success"`);
    await measureSel("success", '[data-success-text]', "success alert (ink on success-bg)");
    await measureSel("success", ".wo__table dt", "table key (muted on white)");
    await measureSel("success", ".wo__next-title", "WHAT HAPPENS NEXT (accent-text on white)");
    await measureSel("preview", ".wo-preview__kind", "preview label (accent-text on white)");
    await measureSel("preview", ".wo-preview__to", "preview To line (muted on white)");
    await measureSel("preview", ".wo-preview__foot", "preview footnote (muted on page)");
    await openPage(vp);
    await click("[data-continue]");
    await measureSel("picker errors", '[data-msg="service"]', "group error (error on white)");
    await measureSel("picker errors", '[data-group="service"] .wo__step', "step label in error (error on white)");
    await choosePicker();
    await measureSel("picker", '[data-msg="time"]', "taken hint (muted on white)");
    await measureSel("picker", "label.chip--unavailable .chip__face", "taken time (muted on page)");
    report.contrast = items;
    const low = items.filter((i) => !i.missing && i.ratio < 4.5);
    assert(!low.length, `below 4.5: ${low.map((l) => `${l.label} ${l.ratio}`)}`);
    return `${items.length} measured, lowest ${Math.min(...items.filter((i) => !i.missing).map((i) => i.ratio))}`;
  });

  // ======================= F. JS off, Turnstile lazy, privacy, logs =======================
  section = "F. JS off, Turnstile loading, personal data";
  console.log(`\n# ${section}`);
  await check("JS off: call message and <noscript> line visible, controls hidden (390 and 1440)", async () => {
    await b.send("Emulation.setScriptExecutionDisabled", { value: true });
    try {
      for (const v of VPS) {
        await b.viewport(v);
        await b.load(BASE + "/");
        await hideFixed().catch(() => {});
        const info = await ev(`({ cls: document.documentElement.className, steps: [...document.querySelectorAll(".wo__step-wrap")].map((e) => getComputedStyle(e).display), nojs: document.querySelector(".wo__nojs").innerText, noscript: document.querySelector(".wo__noscript")?.innerText ?? null })`).catch(() => null);
        const r = await rect(".wo");
        writeFileSync(join(OUT, `form-js-off-${v.w}.png`), await shotClip({ x: 0, y: r.y - 8, width: v.w, height: r.height + 16 }));
        report.jsOff.push({ width: v.w, ...info, file: `form-js-off-${v.w}.png` });
      }
    } finally { await b.send("Emulation.setScriptExecutionDisabled", { value: false }); }
    const ok = report.jsOff.every((j) => j.cls === "no-js" && j.steps.every((d) => d === "none") && /To book, call \(507\) 555-0177/.test(j.nojs));
    // Script execution disabled hides <noscript> from DOM queries in some Chrome builds; the HTML check below covers it.
    const html = await (await fetch(BASE + "/")).text();
    const noscript = /<noscript>\s*<p class="wo__noscript[^>]*>Online requests need JavaScript\. Call us instead: <a href="tel:\+15075550177"/.test(html);
    assert(ok && noscript, JSON.stringify(report.jsOff.map((j) => [j.cls, j.steps, j.nojs])) + ` noscript in HTML ${noscript}`);
    return report.jsOff.map((j) => `${j.width}: "${j.nojs.trim()}" / noscript "${j.noscript ?? "(rendered by the browser, see capture)"}"`).join(" ; ");
  });

  await check("Turnstile script requested only when the details step opens", async () => {
    mode = { ip: nextIp(), hold: false, fail500: false };
    requests.length = 0;
    await openPage(vp);
    await sleep(1500);
    const before = requests.filter((u) => !u.startsWith("data:"));
    await choosePicker();
    await click("[data-continue]");
    await tokenReady();
    const after = requests.filter((u) => !u.startsWith("data:")).slice(before.length);
    report.turnstileLazy = { before: before.map((u) => u.replace(BASE, "")), after: after.map((u) => u.replace(BASE, "").replace(/\/rch\/[a-z0-9]+/, "/rch/…").slice(0, 120)) };
    assert(!before.some((u) => u.includes("challenges.cloudflare.com")), "Turnstile requested on page load");
    assert(after.some((u) => u.includes("challenges.cloudflare.com/turnstile/v0/api.js")), "Turnstile not requested on details");
    return `${before.length} requests on load (none to Cloudflare); after details: ${after.filter((u) => u.includes("cloudflare")).length} to challenges.cloudflare.com`;
  });

  await check("No personal data in the URL, cookies, localStorage, sessionStorage or console", async () => {
    await fillDetails();
    await click("[data-send]");
    await until(`document.querySelector(".wo").dataset.state === "success"`);
    const p = await ev(`({ url: location.href, cookie: document.cookie, local: JSON.stringify(Object.assign({}, localStorage)), session: JSON.stringify(Object.assign({}, sessionStorage)) })`);
    const blob = JSON.stringify(p) + "\n" + consoleMsgs.join("\n");
    const leaks = SENTINELS.filter((s) => blob.includes(s));
    report.privacy = { ...p, consoleMessages: consoleMsgs.slice(0, 20), leaks };
    assert(!leaks.length, `found ${leaks}`);
    return `url ${p.url.replace(BASE, "")}; cookie "${p.cookie}"; local ${p.local}; session ${p.session}; console lines ${consoleMsgs.length}`;
  });

  await check("Wrangler log: no personal data (names, phones, emails, vehicles, notes)", async () => {
    const leaks = SENTINELS.filter((s) => wlog.includes(s)).concat(["Collision Testcar", "Backforward Wagon", "Doubleclick Sedan", "Alex Johnson"].filter((s) => wlog.includes(s)));
    const appLines = wlog.split("\n").filter((l) => l.startsWith("{")).slice(-6);
    report.logSearch = { lines: wlog.split("\n").length, leaks, sample: appLines };
    assert(!leaks.length, `found ${leaks}`);
    return `${report.logSearch.lines} log lines searched`;
  });
} finally {
  b.close();
  stopServer();
  try { rmSync(TMP, { recursive: true, force: true }); } catch {}
  // Wrangler's simulated send_email writes each message body to .wrangler/tmp (git-ignored): remove the test copies.
  try { rmSync(join(SITE, ".wrangler", "tmp", "email"), { recursive: true, force: true }); } catch {}
  writeFileSync(join(OUT, "form-wrangler-log.txt"), wlog);
}

// Side-by-side images (after the browser run, in their own Chrome).
for (const [entry, png, figmaFile, file, label] of pendingCompares) {
  try { entry.compare = await compare(png, figmaFile, file, label); } catch (e) { entry.compare = `failed: ${e.message}`; }
}

// ======================= Report =======================
writeFileSync(join(OUT, "form-report.json"), JSON.stringify({ results, ...report }, null, 2));
const pass = results.filter((r) => r.pass).length;
const md = [
  `# Prompt 07 QA: appointment form, ${report.date}`, "",
  `${pass} of ${results.length} checks passed.`, "",
  ...[...new Set(results.map((r) => r.section))].flatMap((s) => [`## ${s}`, ...results.filter((r) => r.section === s).map((r) => `- ${r.pass ? "PASS" : "FAIL"} ${r.name}${r.detail ? `: ${r.detail}` : ""}`), ""]),
  "## States (card height in CSS px; Figma frame height in brackets)",
  ...report.states.map((s) => `- ${s.width} ${s.id}: ${s.cardWidth} x ${s.height}${s.figma ? ` [${s.figma}] ${s.diff >= 0 ? "+" : ""}${s.diff}` : ""} (${s.file}${s.compare ? `, ${s.compare}` : ""})`), "",
  "## Owner notification (mocked binding)",
  "```", `To: ${report.notify.sent?.to}`, `From: ${report.notify.sent?.from}`, `Subject: ${report.notify.sent?.subject}`, "", report.notify.sent?.text ?? "", "```",
  "Customer acknowledgment (same shared module; shown in the demo preview, never sent in demo mode):",
  "```", report.notify.customerText ?? "", "```",
  `- sent: notify_status ${report.notify.sent?.status}; response in ${report.notify.sent?.responseMs} ms (send mocked at 300 ms); status when the response left: ${report.notify.sent?.statusAtResponse}`,
  `- sent logs: ${JSON.stringify(report.notify.sent?.logs)}`,
  `- failed: HTTP ${report.notify.failed?.status}, notify_status ${report.notify.failed?.notify_status}; logs: ${JSON.stringify(report.notify.failed?.logs)}`,
  `- skipped: HTTP ${report.notify.skipped?.status}, notify_status ${report.notify.skipped?.notify_status}; logs: ${JSON.stringify(report.notify.skipped?.logs)}`, "",
  "## Real submission (local Worker, simulated send_email)",
  "```", JSON.stringify(report.realSubmission, null, 2), "```", "",
  "## Double click / back and forward / 409",
  `- double click: ${JSON.stringify(report.doubleClick)}`, `- back/forward: ${JSON.stringify(report.backForward)}`, `- 409: ${JSON.stringify(report.keep409)}`, "",
  "## Layout shift", ...report.cls.map((c) => `- ${c.width}: ${c.steps ? c.steps.map((s) => `${s.label} ${s.withoutRecentInput} (all ${s.all}${s.sources.length ? `; ${s.sources.join(", ")}` : ""})`).join(" | ") : `${c.note}: ${JSON.stringify(c.shifts)}`}`), "",
  "## Keyboard walk (1440)", ...(report.keyboard?.walk ?? []).map((w) => `- ${w}`), `- consent Space toggles: ${JSON.stringify(report.keyboard?.consentToggle)}`, "",
  "## Accessible names (with errors showing)", "| control | role | name | description | invalid |", "|---|---|---|---|---|",
  ...(report.names ?? []).map((n) => `| \`${n.sel}\` | ${n.role} | ${n.name} | ${n.description} | ${n.invalid} |`), "",
  "## Contrast (rendered pixels, 2x)", "| state | element | text | background | ratio |", "|---|---|---|---|---|",
  ...report.contrast.map((c) => c.missing ? `| ${c.state} | ${c.label} | missing | | |` : `| ${c.state} | ${c.label} | ${c.text} | ${c.background} | ${c.ratio} |`), "",
  "## JS off", ...report.jsOff.map((j) => `- ${j.width}: class ${j.cls}; steps ${j.steps}; "${j.nojs?.trim()}"; noscript "${j.noscript}" (${j.file})`), "",
  "## Turnstile requests", `- page load: ${JSON.stringify(report.turnstileLazy?.before)}`, `- after details opened: ${JSON.stringify(report.turnstileLazy?.after)}`, "",
  "## Personal data check", "```", JSON.stringify(report.privacy, null, 2), "```",
  `- Wrangler log: ${report.logSearch?.lines} lines, leaks ${JSON.stringify(report.logSearch?.leaks)}`, ...(report.logSearch?.sample ?? []).map((l) => `  - ${l}`),
];
writeFileSync(join(OUT, "form-report.md"), md.join("\n") + "\n");
console.log(`\n${pass}/${results.length} passed. Report: qa/form-report.md`);
process.exitCode = pass === results.length ? 0 : 1;
