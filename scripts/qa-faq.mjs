// Prompt 08 QA: FAQ search in the browser.  Usage (after `npm run build`):  npm run qa:faq
// Serves dist/ itself on 127.0.0.1:8794 (plain node:http, static files only; the FAQ needs no Worker) and drives
// headless Chrome with device-metrics emulation at 390 and 1440, real key and mouse input:
//   states (default, covered query, multi-word query, no match, Clear button, Escape) next to 3:101 / 4:210 / 6:265 /
//   6:279 / 6:543 with heights; keyboard walk; accessible names; live-region text; rendered-pixel contrast; JS off
//   against the Prompt 04 capture (qa/faq-baseline-p04-*.png); layout shift while typing and clearing; network,
//   storage and console while typing; an HTML query shown as text with nothing run.
// Writes qa/faq-report.md and qa/faq-report.json plus captures. Exit code 1 on any FAIL.
import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join, resolve, extname, normalize } from "node:path";
import { launch, sleep } from "./lib/cdp.mjs";
import { decodePng, measure } from "./lib/pixels.mjs";

const SITE = resolve(import.meta.dirname, "..");
const DIST = join(SITE, "dist");
const PORT = Number(process.env.QA_FAQ_PORT ?? 8794);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.QA_DIR ?? "../brief/qa";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png", ".json": "application/json" };

// ---------- static server (dist only) ----------
const server = createServer((req, res) => {
  const url = new URL(req.url, BASE);
  if (url.pathname.startsWith("/api/")) { res.writeHead(200, { "Content-Type": "application/json" }); res.end('{"ok":true,"days":[],"today":"2000-01-01"}'); return; }
  let p = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, "");
  let file = join(DIST, p);
  if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const results = [];
const report = { date: new Date().toISOString(), states: [], keyboard: null, names: null, contrast: [], jsOff: [], cls: [], network: null, privacy: null, html: null };
let section = "";
function rec(name, pass, detail = "") {
  results.push({ section, name, pass: Boolean(pass), detail: String(detail ?? "") });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  (${String(detail).slice(0, 220)})` : ""}`);
}
async function check(name, fn) { try { const d = await fn(); rec(name, true, typeof d === "string" ? d : ""); } catch (e) { rec(name, false, e?.message ?? e); } }
const assert = (c, m) => { if (!c) throw new Error(m); };

const b = await launch({ port: 9371 });
await b.send("Accessibility.enable");
await b.send("Network.enable");
const requests = [];
b.on((m) => { if (m.method === "Network.requestWillBeSent") requests.push(m.params.request.url); });
const consoleMsgs = [];
const dialogs = [];
b.on((m) => {
  if (m.method === "Runtime.consoleAPICalled") consoleMsgs.push(m.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
  if (m.method === "Runtime.exceptionThrown") consoleMsgs.push("[exception] " + (m.params.exceptionDetails?.exception?.description ?? ""));
  if (m.method === "Page.javascriptDialogOpening") { dialogs.push(m.params.message); b.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {}); }
});
await b.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__shifts = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__shifts.push({ v: e.value, input: e.hadRecentInput }); }).observe({ type: "layout-shift", buffered: true });` });

const ev = (x) => b.evaluate(x);
const rect = (sel) => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e || !e.getClientRects().length) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + scrollY, width: r.width, height: r.height }; })()`);
const shotClip = async (clip, scale = 1) => Buffer.from((await b.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...clip, scale } })).data, "base64");
const hideFixed = () => ev(`(() => { const s = document.createElement("style"); s.textContent = ".callbar{display:none!important}"; document.head.append(s); return true; })()`);
const K = { Tab: ["Tab", 9], Enter: ["Enter", 13, "\r"], Space: [" ", 32, " "], Escape: ["Escape", 27], Backspace: ["Backspace", 8] };
async function key(name, shift = false) {
  const [k, vk, text] = K[name];
  const code = k === " " ? "Space" : k;
  await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers: shift ? 8 : 0, ...(text ? { text } : {}) });
  await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers: shift ? 8 : 0 });
  await sleep(50);
}
/** Type like a person: one character at a time (each an input event). */
async function typeText(text) {
  for (const ch of text) { await b.send("Input.dispatchKeyEvent", { type: "char", text: ch }); await sleep(15); }
  await sleep(120);
}
async function click(sel) {
  await ev(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: "center" })`);
  await sleep(30);
  const r = await ev(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await b.send("Input.dispatchMouseEvent", { type: "mousePressed", x: r.x, y: r.y, button: "left", clickCount: 1 });
  await b.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: r.x, y: r.y, button: "left", clickCount: 1 });
  await sleep(80);
}
async function openPage(vp) {
  await b.viewport(vp);
  await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await b.load(BASE + "/");
  await hideFixed();
  await ev(`document.querySelector("#faq").scrollIntoView(); true`);
  await sleep(200);
}
const state = () => ev(`(() => { const s = document.querySelector("#faq"); const vis = (sel) => !s.querySelector(sel).hidden; return {
  value: document.querySelector("#faq-q").value, count: document.querySelector("#faq-count").textContent,
  featured: vis("[data-faq-default]"), results: vis("[data-faq-results]") ? [...s.querySelectorAll("[data-faq-results] .faq__item")].map((d) => (d.open ? "[open] " : "") + d.querySelector("[data-q]").textContent) : null,
  none: vis("[data-faq-none]"), clearShown: !document.querySelector("[data-faq-clear]").hidden, focus: document.activeElement.id || document.activeElement.className }; })()`);

const FIGMA = {
  1440: { default: [486, "figma-faq-desktop-3-101.png"], brake: [null, "figma-faq-results-6-265.png"], "no-match": [null, "figma-faq-no-results-6-279.png"] },
  390: { default: [632, "figma-faq-phone-4-210.png"], "no-match": [null, "figma-faq-phone-no-results-6-543.png"] },
};
const pendingCompares = [];
async function capture(id, vp, note = "") {
  const r = await rect("#faq");
  const png = await shotClip({ x: 0, y: r.y, width: vp.w, height: Math.ceil(r.height) });
  const file = `faq-${id}-${vp.w}.png`;
  writeFileSync(join(OUT, file), png);
  const [figmaH, figmaFile] = FIGMA[vp.w]?.[id] ?? [null, null];
  const entry = { id, width: vp.w, height: Math.round(r.height), list: Math.round((await rect("#faq-list")).height), figma: figmaH, diff: figmaH ? Math.round(r.height) - figmaH : null, file, note, compare: null };
  if (figmaFile) pendingCompares.push([entry, png, figmaFile, `faq-compare-${id}-${vp.w}.png`, `${vp.w}px ${id} (section ${entry.height} tall)`]);
  report.states.push(entry);
  return entry;
}
async function compare(buildPng, figmaFile, file, label) {
  const d = (buf) => "data:image/png;base64," + buf.toString("base64");
  const html = `<!doctype html><body style="margin:0;background:#fff;font:600 14px system-ui"><div style="display:flex;gap:24px;padding:16px;align-items:flex-start">
    <div><p style="margin:0 0 8px">BUILD ${label}</p><img src="${d(buildPng)}" style="display:block;border:1px solid #ccc"></div>
    <div><p style="margin:0 0 8px">FIGMA ${figmaFile}</p><img src="${d(readFileSync(join(OUT, figmaFile)))}" style="display:block;border:1px solid #ccc"></div></div></body>`;
  await b.send("Emulation.setDeviceMetricsOverride", { width: 3000, height: 800, deviceScaleFactor: 1, mobile: false });
  await b.send("Page.navigate", { url: "about:blank" });
  await sleep(150);
  await ev(`document.open(); document.write(${JSON.stringify(html)}); document.close(); Promise.all([...document.images].map((i) => i.decode()))`);
  const size = await ev(`(() => { const r = document.body.firstElementChild.getBoundingClientRect(); return { w: Math.ceil(r.width), h: Math.ceil(r.height) }; })()`);
  writeFileSync(join(OUT, file), await shotClip({ x: 0, y: 0, width: size.w, height: size.h }));
  return file;
}

const VPS = [{ w: 390, h: 844, mobile: true }, { w: 1440, h: 900, mobile: false }];

try {
  for (const vp of VPS) {
    section = `States at ${vp.w}`;
    console.log(`\n# ${section}`);
    await check(`${vp.w}: default: field present, four featured items, first open, empty count`, async () => {
      await openPage(vp);
      const s = await state();
      const n = await ev(`document.querySelectorAll("[data-faq-default] .faq__item").length`);
      const f = await ev(`(() => { const i = document.querySelector("#faq-q"); const r = i.getBoundingClientRect(); return { h: Math.round(r.height), placeholder: i.placeholder, label: i.labels[0].textContent }; })()`);
      const e = await capture("default", vp);
      assert(s.featured && n === 4 && s.count === "" && !s.clearShown && f.h >= 44, JSON.stringify({ s, n, f }));
      return `field ${f.h}px "${f.placeholder}", section ${e.height}px [Figma ${e.figma}]`;
    });
    await check(`${vp.w}: covered query "brake": 2 answers, first open, count "2 answers", focus stays in the field`, async () => {
      await click("#faq-q");
      await typeText("brake");
      const s = await state();
      await capture("brake", vp);
      assert(s.count === "2 answers" && s.results?.length === 2 && s.results[0].startsWith("[open] ") && !s.results[1].startsWith("[open]") && s.focus === "faq-q" && s.clearShown, JSON.stringify(s));
      return s.results.join(" | ");
    });
    await check(`${vp.w}: multi-word query "how much will my brakes cost": the cost answer first`, async () => {
      await click("[data-faq-clear]");
      await typeText("how much will my brakes cost");
      const s = await state();
      await capture("multi-word", vp);
      assert(s.results?.[0] === "[open] How will I know what brake work costs?", JSON.stringify(s));
      return `${s.count}: ${s.results.join(" | ")}`;
    });
    await check(`${vp.w}: no match "tow truck" (6:279): frame wording, click-to-call and #book links, query not shown`, async () => {
      await click("[data-faq-clear]");
      await typeText("tow truck");
      const s = await state();
      const box = await ev(`(() => { const n = document.querySelector("[data-faq-none]"); return { text: n.innerText.replace(/\\s+/g, " ").trim(), links: [...n.querySelectorAll("a")].map((a) => a.textContent.trim() + " -> " + a.getAttribute("href")), echoes: document.querySelector("#faq").innerText.includes("tow truck") }; })()`);
      await capture("no-match", vp);
      assert(s.none && s.count === "0 answers" && !s.featured, JSON.stringify(s));
      assert(box.links.join("|") === "Call (507) 555-0177 -> tel:+15075550177|Request an appointment -> #book" && !box.echoes, JSON.stringify(box));
      return `${box.text} | ${box.links.join(" ; ")}`;
    });
    await check(`${vp.w}: "Request an appointment" in the no-match box moves focus to the work-order card`, async () => {
      await click('[data-faq-none] a[href="#book"]');
      await sleep(200);
      const f = await ev(`document.activeElement.id`);
      assert(f === "book", `focus ${f}`);
      return "focus on #book";
    });
    await check(`${vp.w}: Clear button: empties the field, featured list back, focus in the field`, async () => {
      await ev(`document.querySelector("#faq").scrollIntoView(); true`);
      await click("#faq-q");
      const s = await (async () => { await click("[data-faq-clear]"); return state(); })();
      await capture("cleared", vp);
      assert(s.value === "" && s.featured && s.count === "" && s.focus === "faq-q" && !s.clearShown, JSON.stringify(s));
      return "default list, focus in field";
    });
    await check(`${vp.w}: Escape clears`, async () => {
      await typeText("hours");
      const mid = await state();
      await key("Escape");
      const s = await state();
      assert(mid.results?.length && s.value === "" && s.featured && s.focus === "faq-q", JSON.stringify({ mid, s }));
      return `"hours" -> ${mid.results.join(" | ")}; Escape -> default`;
    });
    await check(`${vp.w}: layout shift while typing and clearing (target 0.0000)`, async () => {
      await ev(`window.__shifts.splice(0); true`);
      for (const q of ["brake", "tow truck", "hours", "appointment", "how much will my brakes cost", "x"]) {
        await click("#faq-q");
        await typeText(q);
        await key("Escape");
      }
      await sleep(300);
      const sh = await ev(`window.__shifts.splice(0)`);
      const all = sh.reduce((a, x) => a + x.v, 0), noInput = sh.filter((x) => !x.input).reduce((a, x) => a + x.v, 0);
      report.cls.push({ width: vp.w, all: +all.toFixed(4), withoutRecentInput: +noInput.toFixed(4), count: sh.length });
      assert(noInput === 0, `shift without input ${noInput}`);
      return `all ${all.toFixed(4)} (every shift right after a key press), without recent input ${noInput.toFixed(4)}`;
    });
  }

  // ---------- keyboard, names, live text ----------
  section = "Keyboard and names (1440)";
  console.log(`\n# ${section}`);
  await check("Keyboard walk: Tab into the field, type, Tab to Clear and the first result, Space / Enter toggle, Clear by keyboard", async () => {
    await openPage(VPS[1]);
    const where = () => ev(`(() => { const e = document.activeElement; return e.id ? "#" + e.id : (e.getAttribute("aria-label") || e.className + " " + (e.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 50)); })()`);
    // Focus the last focusable element before the field, then Tab.
    await ev(`(() => { const all = [...document.querySelectorAll("a[href], button, input, summary, [tabindex]:not([tabindex='-1'])")].filter((e) => e.getClientRects().length && !e.closest("[hidden]")); const i = all.indexOf(document.querySelector("#faq-q")); all[i - 1].focus(); return true; })()`);
    const walk = [];
    const step = async (k, label = k, shift = false) => { await key(k, shift); walk.push(`${label} -> ${await where()}`); };
    await step("Tab");
    await typeText("brake"); walk.push(`type "brake" -> ${await where()}; live "${await ev(`document.querySelector("#faq-count").textContent`)}"`);
    await step("Tab");
    await step("Tab");
    const open0 = await ev(`document.querySelector("[data-faq-results] details").open`);
    await step("Space", "Space");
    const open1 = await ev(`document.querySelector("[data-faq-results] details").open`);
    await step("Enter", "Enter");
    const open2 = await ev(`document.querySelector("[data-faq-results] details").open`);
    await step("Tab", "Tab", true);
    await step("Enter", "Enter on Clear");
    const s = await state();
    walk.push(`after Clear: value "${s.value}", featured ${s.featured}, live "${s.count}"`);
    report.keyboard = { walk, toggles: [open0, open1, open2] };
    assert(walk[0].endsWith("#faq-q") && walk[2].includes("Clear search") && walk[3].includes("faq__q"), walk.slice(0, 4).join(" / "));
    assert(open0 === true && open1 === false && open2 === true, `toggles ${open0} ${open1} ${open2}`);
    assert(s.value === "" && s.featured && s.focus === "faq-q", JSON.stringify(s));
    return walk.join(" ; ").slice(0, 200);
  });
  await check("Accessible names: search landmark, field \"Search\", button \"Clear search\", result summaries, live region", async () => {
    await click("#faq-q");
    await typeText("brake");
    const out = [];
    for (const sel of [".faq__search", "#faq-q", "[data-faq-clear]", "[data-faq-results] summary", "#faq-count"]) {
      const { result } = await b.send("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(sel)})` });
      const ax = await b.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false });
      const n = ax.nodes.find((x) => !x.ignored) ?? ax.nodes[0];
      out.push({ sel, role: n?.role?.value, name: n?.name?.value ?? "", description: n?.description?.value ?? "", live: (n?.properties ?? []).find((p) => p.name === "live")?.value?.value ?? "" });
    }
    report.names = out;
    const by = Object.fromEntries(out.map((o) => [o.sel, o]));
    assert(by[".faq__search"].role === "search" && by["#faq-q"].name === "Search" && by["[data-faq-clear]"].name === "Clear search" && by["#faq-count"].live === "polite" && !/[+−]\s*$/.test(by["[data-faq-results] summary"].name), JSON.stringify(out));
    return out.map((o) => `${o.role} "${o.name}"${o.description ? ` (desc "${o.description}")` : ""}${o.live ? ` live=${o.live}` : ""}`).join("; ");
  });
  await check("Contrast on rendered pixels", async () => {
    const items = [];
    const m = async (sel, label) => {
      await ev(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: "center" })`);
      await sleep(250);
      const r = await rect(sel);
      if (!r) return items.push({ label, sel, missing: true });
      const inset = sel === "#faq-q" ? 4 : 0;   // inside the field's border: the placeholder against the white fill
      const raw = await shotClip({ x: r.x + inset, y: r.y + inset, width: Math.min(r.width - 60, 600) - inset, height: r.height - 2 * inset }, 2);
      items.push({ label, sel, ...measure(decodePng(raw), 2) });
    };
    await m("#faq-count", "count line (muted on page)");
    await m("[data-faq-results] .faq__a", "answer (muted on page)");
    await m("[data-faq-results] .faq__qtext", "question (ink on page)");
    await key("Escape");
    await ev(`document.querySelector("#faq-q").blur(); true`);
    await b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });   // no hover border
    await m("#faq-q", "placeholder (muted on white)");
    await click("#faq-q");
    await typeText("tow truck");
    await m(".faq__none-title", "no-match title (ink on white)");
    await m(".faq__none-text", "no-match text (muted on white)");
    await m('.faq__none a[href^="tel"]', "Call button (ink on orange)");
    await m('.faq__none a[href="#book"]', "Request button (ink on white)");
    report.contrast = items;
    const low = items.filter((i) => !i.missing && i.ratio < 4.5);
    assert(!low.length && !items.some((i) => i.missing), `low/missing: ${JSON.stringify(low.concat(items.filter((i) => i.missing)))}`);
    return items.map((i) => `${i.label} ${i.ratio}`).join("; ");
  });

  // ---------- safety, network, privacy ----------
  section = "Safety, network, privacy";
  console.log(`\n# ${section}`);
  await check("HTML query <img src=x onerror=alert(1)> is plain text: no element, no dialog, no request, no match", async () => {
    await openPage(VPS[1]);
    requests.length = 0;
    dialogs.length = 0;
    await click("#faq-q");
    const q = "<img src=x onerror=alert(1)>";
    await typeText(q);
    await sleep(500);
    const r = await ev(`({ value: document.querySelector("#faq-q").value, imgs: document.querySelectorAll("#faq img, #faq-list img").length, none: !document.querySelector("[data-faq-none]").hidden, inHtml: document.querySelector("#faq").innerHTML.includes("onerror") })`);
    report.html = { ...r, dialogs: [...dialogs], requests: [...requests] };
    assert(r.value === q && r.imgs === 0 && r.none && !r.inHtml && dialogs.length === 0 && requests.length === 0, JSON.stringify(report.html));
    return `field value kept as typed; 0 img elements; no dialog; no request; no-match shown; section HTML has no "onerror"`;
  });
  await check("Typing makes no network requests; nothing in URL, cookies, storage or console", async () => {
    await key("Escape");
    requests.length = 0;
    consoleMsgs.length = 0;
    for (const q of ["brake", "where are you", "is this a real shop", "Qa-Sentinel-Query"]) { await typeText(q); await key("Escape"); }
    await typeText("Qa-Sentinel-Query");
    const p = await ev(`({ url: location.href, cookie: document.cookie, local: JSON.stringify(Object.assign({}, localStorage)), session: JSON.stringify(Object.assign({}, sessionStorage)) })`);
    report.network = { requestsWhileTyping: [...requests] };
    report.privacy = { ...p, console: [...consoleMsgs] };
    const leak = JSON.stringify(p).includes("Sentinel") || consoleMsgs.join(" ").includes("Sentinel");
    assert(!requests.length && !leak && !consoleMsgs.length, JSON.stringify({ requests, p, consoleMsgs }));
    return `0 requests; url ${p.url.replace(BASE, "")}; cookie "${p.cookie}"; local ${p.local}; session ${p.session}; console lines 0`;
  });

  // ---------- JS off ----------
  section = "JS off";
  console.log(`\n# ${section}`);
  for (const vp of [...VPS.slice(0, 1), { w: 768, h: 1024, mobile: false }, VPS[1]]) {
    await check(`${vp.w}: JS off equals the Prompt 04 section (no field, Prompt 04 sentence, same pixels)`, async () => {
      await b.send("Emulation.setScriptExecutionDisabled", { value: true });
      try {
        await b.viewport(vp);
        await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
        await b.load(BASE + "/");
        await hideFixed();
        const info = await ev(`({ cls: document.documentElement.className, field: document.querySelector(".faq__search").getClientRects().length > 0, lead: [...document.querySelectorAll(".faq__lead")].filter((e) => e.getClientRects().length).map((e) => e.textContent), items: document.querySelectorAll("[data-faq-default] .faq__item").length, count: document.querySelector("#faq-count").getClientRects().length })`);
        const r = await rect("#faq");
        const png = await shotClip({ x: 0, y: r.y, width: vp.w, height: Math.ceil(r.height) });
        const file = `faq-js-off-${vp.w}.png`;
        writeFileSync(join(OUT, file), png);
        const basePath = join(OUT, `faq-baseline-p04-${vp.w}.png`);
        let diff = "no baseline";
        if (existsSync(basePath)) {
          const A = decodePng(readFileSync(basePath)), B = decodePng(png);
          if (A.w !== B.w || A.h !== B.h) diff = `size ${A.w}x${A.h} vs ${B.w}x${B.h}`;
          else { let n = 0; for (let y = 0; y < A.h; y++) for (let x = 0; x < A.w; x++) if (A.at(x, y) !== B.at(x, y)) n++; diff = `${n} differing pixels`; }
        }
        report.jsOff.push({ width: vp.w, ...info, height: Math.round(r.height), file, diff });
        assert(info.cls === "no-js" && !info.field && info.items === 4 && info.lead.length === 1 && info.lead[0].startsWith("The questions people ask most") && diff === "0 differing pixels", JSON.stringify({ ...info, diff }));
        return `${Math.round(r.height)}px, ${diff} vs faq-baseline-p04-${vp.w}.png`;
      } finally { await b.send("Emulation.setScriptExecutionDisabled", { value: false }); }
    });
  }
} finally {
  for (const [entry, png, figmaFile, file, label] of pendingCompares) {
    try { entry.compare = await compare(png, figmaFile, file, label); } catch (e) { entry.compare = `failed: ${e.message}`; }
  }
  b.close();
  server.close();
}

writeFileSync(join(OUT, "faq-report.json"), JSON.stringify({ results, ...report }, null, 2));
const pass = results.filter((r) => r.pass).length;
const md = [
  `# Prompt 08 QA: FAQ search, ${report.date}`, "", `${pass} of ${results.length} checks passed.`, "",
  ...[...new Set(results.map((r) => r.section))].flatMap((s) => [`## ${s}`, ...results.filter((r) => r.section === s).map((r) => `- ${r.pass ? "PASS" : "FAIL"} ${r.name}${r.detail ? `: ${r.detail}` : ""}`), ""]),
  "## Captures (section height; list height; Figma frame height in brackets where the frame is the section)",
  ...report.states.map((s) => `- ${s.width} ${s.id}: section ${s.height}, list ${s.list}${s.figma ? ` [${s.figma}] ${s.diff >= 0 ? "+" : ""}${s.diff}` : ""} (${s.file}${s.compare ? `, ${s.compare}` : ""})`), "",
  "## Keyboard walk (1440)", ...(report.keyboard?.walk ?? []).map((w) => `- ${w}`), `- details open before / after Space / after Enter: ${JSON.stringify(report.keyboard?.toggles)}`, "",
  "## Accessible names", "| element | role | name | description | live |", "|---|---|---|---|---|",
  ...(report.names ?? []).map((n) => `| \`${n.sel}\` | ${n.role} | ${n.name} | ${n.description} | ${n.live} |`), "",
  "## Contrast (rendered pixels, 2x)", "| element | text | background | ratio |", "|---|---|---|---|",
  ...report.contrast.map((c) => `| ${c.label} | ${c.text} | ${c.background} | ${c.ratio} |`), "",
  "## Layout shift while typing and clearing", ...report.cls.map((c) => `- ${c.width}: without recent input ${c.withoutRecentInput}; all ${c.all} (${c.count} entries, each within 500 ms of a key press)`), "",
  "## HTML query", "```", JSON.stringify(report.html, null, 2), "```",
  "## Network and privacy while typing", "```", JSON.stringify({ ...report.network, ...report.privacy }, null, 2), "```",
  "## JS off", ...report.jsOff.map((j) => `- ${j.width}: class ${j.cls}, field shown ${j.field}, lead ${JSON.stringify(j.lead)}, ${j.items} items, ${j.height}px, ${j.diff} (${j.file})`),
];
writeFileSync(join(OUT, "faq-report.md"), md.join("\n") + "\n");
console.log(`\n${pass}/${results.length} passed. Report: qa/faq-report.md`);
process.exitCode = pass === results.length ? 0 : 1;
