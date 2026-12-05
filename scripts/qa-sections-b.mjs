// Prompt 04 QA: FAQ, Hours and service area, CTA band, footer, live status line.
// At 390 / 768 / 1440 (device-metrics emulation): each section's capture, height versus Figma, scrollWidth/innerWidth,
// and a side-by-side image with the Figma frame (qa/figma-<section>-*.png, saved from get_screenshot).
// Then: contrast on rendered pixels, keyboard walk (7 new Tab stops; Enter and Space toggle a summary; the CTA link
// moves focus to #book), live status line (allowed strings, fixed clocks, CLS 0, no truncation), JS-off captures.
// No npm dependencies (Node 22+). Run with the site up (`npm run worker:dev`), then `npm run qa:sections-b`.
// Exit code 1 if any check fails. QA_FORCE_FAIL=sections-b forces one failure.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch, sleep } from "./lib/cdp.mjs";
import { decodePng, measure } from "./lib/pixels.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const OUT = process.env.QA_DIR ?? "../brief/qa";

const SECTIONS = [
  { id: "faq", sel: "#faq", figma: { 1440: [486, "figma-faq-desktop-3-101.png"], 390: [632, "figma-faq-phone-4-210.png"] } },
  { id: "hours", sel: "#hours", figma: { 1440: [674, "figma-hours-desktop-21-114.png"], 390: [972, "figma-hours-phone-22-113.png"] } },
  { id: "cta", sel: "#cta", figma: { 1440: [253, "figma-cta-desktop-3-127.png"], 390: [311, "figma-cta-phone-4-233.png"] } },
  { id: "footer", sel: "footer.site-footer", figma: { 1440: [224, "figma-footer-desktop-3-134.png"], 390: [476, "figma-footer-phone-4-239.png"] } },
];
const VIEWPORTS = [
  { w: 390, h: 844, mobile: true },
  { w: 768, h: 1024, mobile: false },
  { w: 1440, h: 900, mobile: false },
];
const ALLOWED = [
  "OPEN NOW · CLOSES 5:30 PM TODAY",
  "CLOSED · OPENS 7:30 AM TODAY",
  "CLOSED · OPENS 7:30 AM TOMORROW",
  "CLOSED · OPENS MON 7:30 AM",
];
const STATIC = "HOURS · MON-FRI 7:30 AM - 5:30 PM";

const b = await launch({ port: 9347 });
// Static, final-state checks: reduced motion so the rail fill and the hero draw-in (Prompt 05) are complete at once.
await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
const report = { date: new Date().toISOString(), viewports: [], contrast: [], keyboard: null, status: [], jsOff: [] };
const rect = (sel) => b.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + scrollY, width: r.width, height: r.height }; })()`);
const hideFixed = () => b.evaluate(`(() => { const s = document.createElement("style"); s.textContent = ".callbar{display:none!important}"; document.head.append(s); return true; })()`);
const shotClip = async (clip, scale = 1) => Buffer.from((await b.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...clip, scale } })).data, "base64");
const key = async (k, code, vk, text) => {
  await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
  await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
  await sleep(60);
};
// Inputs are named by their <label> (minus aria-hidden parts), as the accessibility tree names them (Prompt 05 fix).
const where = () => b.evaluate(`(() => { const e = document.activeElement; const sec = e.closest("section[id]")?.id ?? e.closest("footer, header, nav, aside")?.tagName.toLowerCase() ?? "page"; return { sec, tag: e.tagName.toLowerCase(), id: e.id, text: (e.getAttribute("aria-label") || (e.labels?.[0] ? (() => { const c = e.labels[0].cloneNode(true); c.querySelectorAll("[aria-hidden=true]").forEach((x) => x.remove()); return c.textContent; })() : "") || e.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 48) }; })()`);
/** Fixed clock for the page (Date only; timers keep running). */
const clockScript = (iso) => `(() => { const T = ${Date.parse(iso)}, R = Date; class D extends R { constructor(...a) { super(...(a.length ? a : [T])); } static now() { return T; } } window.Date = D; })();`;

async function compare(buildPng, figmaFile, file, labelW) {
  const figmaPath = join(OUT, figmaFile);
  if (!existsSync(figmaPath)) return null;
  const d = (buf) => "data:image/png;base64," + buf.toString("base64");
  const html = `<!doctype html><body style="margin:0;background:#fff;font:600 14px system-ui">
    <div style="display:flex;gap:24px;padding:16px;align-items:flex-start">
      <div><p style="margin:0 0 8px">BUILD (${labelW}px)</p><img src="${d(buildPng)}" style="display:block;border:1px solid #ccc"></div>
      <div><p style="margin:0 0 8px">FIGMA ${figmaFile}</p><img src="${d(readFileSync(figmaPath))}" style="display:block;border:1px solid #ccc"></div>
    </div></body>`;
  await b.send("Emulation.setDeviceMetricsOverride", { width: labelW * 2 + 80, height: 800, deviceScaleFactor: 1, mobile: false });
  await b.send("Page.navigate", { url: "about:blank" });
  await sleep(150);
  await b.evaluate(`document.open(); document.write(${JSON.stringify(html)}); document.close(); Promise.all([...document.images].map((i) => i.decode()))`);
  const size = await b.evaluate(`({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight })`);
  writeFileSync(join(OUT, file), await shotClip({ x: 0, y: 0, width: size.w, height: size.h }));
  return file;
}

try {
  // 1. Viewports.
  for (const vp of VIEWPORTS) {
    await b.viewport(vp);
    await b.load(BASE + "/");
    await hideFixed();
    const m = await b.evaluate(`({ scrollWidth: document.documentElement.scrollWidth, innerWidth: innerWidth })`);
    const entry = { width: vp.w, ...m, overflow: m.scrollWidth > vp.w || m.innerWidth > vp.w, sections: [] };
    const shots = [];
    for (const s of SECTIONS) {
      const r = await rect(s.sel);
      const png = await shotClip({ x: 0, y: r.y, width: vp.w, height: Math.ceil(r.height) });
      const file = `sections-b-${s.id}-${vp.w}.png`;
      writeFileSync(join(OUT, file), png);
      const [figmaH, figmaFile] = s.figma[vp.w] ?? [null, null];
      entry.sections.push({ id: s.id, height: Math.round(r.height), figma: figmaH, diff: figmaH ? Math.round(r.height) - figmaH : null, file });
      if (figmaFile) shots.push([s.id, png, figmaFile]);
    }
    entry.detail = await b.evaluate(`(() => {
      const all = (sel) => [...document.querySelectorAll(sel)].map((e) => Math.round(e.getBoundingClientRect().height));
      const r = (sel) => { const e = document.querySelector(sel); if (!e) return null; const x = e.getBoundingClientRect(); return Math.round(x.width) + "x" + Math.round(x.height); };
      return { faqItems: all(".faq__item"), summaries: all(".faq__q"), hoursRows: all(".hours__table tr"), area: r(".area"), ctaButtons: all(".cta .btn"),
        footerCells: [...document.querySelectorAll(".titleblock__cell")].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().width) + "x" + Math.round(e.getBoundingClientRect().height)),
        areaLabelsInside: [...document.querySelectorAll(".area > span:not(.area__line)")].filter((e) => getComputedStyle(e).display !== "none").every((e) => { const a = document.querySelector(".area").getBoundingClientRect(), x = e.getBoundingClientRect(); return x.left >= a.left && x.right <= a.right && x.top >= a.top && x.bottom <= a.bottom; }),
        areaLabelFontPx: getComputedStyle(document.querySelector(".area__foot")).fontSize };
    })()`);
    report.viewports.push(entry);
    for (const [id, png, figmaFile] of shots) entry.sections.find((x) => x.id === id).compare = await compare(png, figmaFile, `compare-${id}-${vp.w}.png`, vp.w);
  }

  // 2. Contrast on rendered pixels (1440, device scale 2). Status line read with JS off (static line) and on (live).
  await b.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await b.load(BASE + "/");
  await hideFixed();
  const targets = [
    ["[data-status-text]", "on-navy status text on deep-ink (12px mono)"],
    ["#faq .section-heading__eyebrow", "accent-text on page (12px mono)"],
    ["#faq .section-heading__title", "ink on page (40px)"],
    [".faq__lead--search", "muted on page (the intro shown with JS on; Prompt 08)"],
    [".faq__qtext", "ink question on page (18px bold)"],
    [".faq__a", "muted answer on page"],
    ["FAQ_MARKER", "accent-text +/- marker on page (24px bold, graphic)"],
    ["#hours .section-heading__eyebrow", "accent-text on white (12px mono)"],
    ["#hours .section-heading__title", "ink on white (40px)"],
    [".hours__table th", "ink on white (14px semibold)"],
    [".hours__table td", "ink on white (14px mono)"],
    [".hours__link", "ink phone link on white (14px mono)"],
    [".hours__note", "muted on white"],
    [".hours__sample", "muted on white (12px mono)"],
    [".area__head--left", "muted on white (12px mono)"],
    [".area__head--right", "muted on white (12px mono)"],
    [".area__label--30", "ink on white (12px mono)"],
    [".area__label--15", "ink on white (12px mono)"],
    [".area__label--shop", "ink on white (12px mono)"],
    [".area__foot", "accent-text on white (12px mono)"],
    [".cta__title", "ink on orange (40px)"],
    [".cta .btn--secondary", "on-navy on navy button (16px bold)"],
    [".cta .btn--outline", "ink on orange, outline button (16px bold)"],
    [".titleblock dt", "steel key on deep-ink (12px mono)"],
    [".titleblock dd", "on-navy value on deep-ink"],
    [".site-footer__disclosure", "steel on deep-ink (14px)"],
  ];
  for (const [sel, note] of targets) {
    const r = sel === "FAQ_MARKER"
      ? await b.evaluate(`(() => { const q = document.querySelector(".faq__q"); const r = q.getBoundingClientRect(); return { x: Math.floor(r.right - 18), y: Math.floor(r.top + scrollY + 20), width: 18, height: 32 }; })()`)
      : await b.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const rg = document.createRange(); rg.selectNodeContents(e); const r = rg.getBoundingClientRect(); return { x: Math.floor(r.x), y: Math.floor(r.y + scrollY), width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()`);
    const png = decodePng(await shotClip(r, 2));
    const large = sel === "FAQ_MARKER" ? true : await b.evaluate(`(() => { const s = getComputedStyle(document.querySelector(${JSON.stringify(sel)})); const px = parseFloat(s.fontSize); return px >= 24 || (px >= 18.66 && +s.fontWeight >= 700); })()`);
    report.contrast.push({ selector: sel, note, large, ...measure(png, 2) });
  }

  // 3. Keyboard (1440): Tab from the top until the footer; list the stops in the new sections.
  await b.viewport(VIEWPORTS[2]);
  await b.load(BASE + "/");
  const stops = [];
  for (let i = 0; i < 120; i++) {
    await key("Tab", "Tab", 9);
    const w = await where();
    stops.push(w);
    if (w.sec === "footer" && w.tag === "a") break;
  }
  const newStops = stops.filter((s) => ["faq", "hours", "cta"].includes(s.sec));
  // Toggle: focus the second summary, Space opens, Enter closes; first summary closes with Enter.
  const toggle = await b.evaluate(`(() => { const s = document.querySelectorAll(".faq__q")[1]; s.focus(); return s.parentElement.open; })()`);
  await key(" ", "Space", 32, " ");
  const afterSpace = await b.evaluate(`document.querySelectorAll(".faq__item")[1].open`);
  await key("Enter", "Enter", 13, "\r");
  const afterEnter = await b.evaluate(`document.querySelectorAll(".faq__item")[1].open`);
  const summaryRole = await (async () => {
    const { result } = await b.send("Runtime.evaluate", { expression: `document.querySelector(".faq__q")` });
    const r = await b.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false });
    const n = r.nodes.find((x) => !x.ignored) ?? r.nodes[0];
    return { role: n?.role?.value, name: n?.name?.value, expanded: n?.properties?.find((p) => p.name === "expanded")?.value?.value };
  })().catch((e) => ({ error: e.message }));
  // CTA "Request an appointment" with Enter: focus lands on the #book card.
  await b.evaluate(`document.querySelector(".cta .btn--secondary").focus()`);
  await key("Enter", "Enter", 13, "\r");
  await sleep(900);
  const ctaFocus = await where();
  const bookInView = await b.evaluate(`(() => { const r = document.querySelector("#book").getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; })()`);
  const summaryHeights = await b.evaluate(`[...document.querySelectorAll(".faq__q")].map((e) => Math.round(e.getBoundingClientRect().height))`);
  report.keyboard = { stops: stops.map((s) => `${s.sec}: ${s.tag}${s.id ? "#" + s.id : ""} ${JSON.stringify(s.text)}`), newStops: newStops.map((s) => `${s.sec}: ${s.tag} ${JSON.stringify(s.text)}`),
    toggle: { startOpen: toggle, afterSpace, afterEnter }, summaryRole, ctaFocus, bookInView, summaryHeights };

  // 4. Live status line: real clock and fixed clocks, at 390 and 1440; CLS and no truncation.
  const clocks = [
    ["real clock", null, null],
    ["Mon 10:00 CST", "2026-11-30T16:00:00Z", "OPEN NOW · CLOSES 5:30 PM TODAY"],
    ["Mon 06:00 CST", "2026-11-30T12:00:00Z", "CLOSED · OPENS 7:30 AM TODAY"],
    ["Tue 19:00 CST", "2026-12-02T01:00:00Z", "CLOSED · OPENS 7:30 AM TOMORROW"],
    ["Sat 12:00 CST", "2026-12-05T18:00:00Z", "CLOSED · OPENS MON 7:30 AM"],
  ];
  for (const vp of [VIEWPORTS[0], VIEWPORTS[2]]) {
    for (const [label, iso, expect] of clocks) {
      await b.viewport(vp);
      const ids = [];
      ids.push((await b.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: "layout-shift", buffered: true });` })).identifier);
      if (iso) ids.push((await b.send("Page.addScriptToEvaluateOnNewDocument", { source: clockScript(iso) })).identifier);
      await b.load(BASE + "/");
      await sleep(400);
      const s = await b.evaluate(`(() => { const p = document.querySelector('[data-status-line="live"]'), t = p.querySelector("[data-status-text]"), bar = document.querySelector(".topbar__inner");
        const dot = getComputedStyle(p.querySelector(".status__dot")).backgroundColor; const r = t.getBoundingClientRect();
        return { text: t.textContent, cls: window.__cls, barHeight: bar.getBoundingClientRect().height, dot, state: p.className.replace("status ", ""),
          truncated: t.scrollWidth > t.clientWidth + 1 || r.right > innerWidth, right: Math.round(r.right), lines: Math.round(r.height / 16) }; })()`);
      for (const id of ids) await b.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: id });
      report.status.push({ width: vp.w, clock: label, expect, ...s, ok: ALLOWED.includes(s.text) && (!expect || s.text === expect) && s.cls < 0.001 && !s.truncated && s.lines === 1 && s.barHeight === (vp.w >= 768 ? 36 : 32) });
    }
  }
  // Capture the bar in two states at 390 (open, closed) for the report.
  for (const [iso, name] of [["2026-11-30T16:00:00Z", "open"], ["2026-12-05T18:00:00Z", "closed"]]) {
    await b.viewport(VIEWPORTS[0]);
    const id = (await b.send("Page.addScriptToEvaluateOnNewDocument", { source: clockScript(iso) })).identifier;
    await b.load(BASE + "/");
    writeFileSync(join(OUT, `status-${name}-390.png`), await shotClip({ x: 0, y: 0, width: 390, height: 32 }, 2));
    await b.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: id });
  }

  // 5. JS off (390 and 1440): static status line, every FAQ answer reachable by opening its item, Hours and CTA intact.
  await b.send("Emulation.setScriptExecutionDisabled", { value: true });
  for (const vp of [VIEWPORTS[0], VIEWPORTS[2]]) {
    await b.viewport(vp);
    await b.load(BASE + "/");
    await hideFixed();
    await sleep(400);
    const before = await b.evaluate(`[...document.querySelectorAll(".faq__item")].map((d) => d.open)`);
    // Open the closed items with real clicks (no page script involved).
    for (let i = 1; i < 4; i++) {
      await b.evaluate(`document.querySelectorAll(".faq__q")[${i}].scrollIntoView({ block: "center", behavior: "instant" })`);
      const c = await b.evaluate(`(() => { const r = document.querySelectorAll(".faq__q")[${i}].getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; })()`);
      for (const type of ["mousePressed", "mouseReleased"]) await b.send("Input.dispatchMouseEvent", { type, x: c.x, y: c.y, button: "left", clickCount: 1 });
      await sleep(80);
    }
    const info = await b.evaluate(`(() => {
      const vis = (e) => !!e && e.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }) && e.getBoundingClientRect().height > 0;
      return {
        htmlClass: document.documentElement.className,
        status: document.querySelector('[data-status-line="live"] [data-status-text]').textContent,
        faqOpenAfterClicks: [...document.querySelectorAll(".faq__item")].map((d) => d.open),
        answersVisible: [...document.querySelectorAll(".faq__a")].filter(vis).length,
        hoursRows: document.querySelectorAll(".hours__table tr").length,
        phoneLink: document.querySelector(".hours__link")?.getAttribute("href"),
        areaVisible: vis(document.querySelector(".area")),
        sampleLine: vis(document.querySelector(".hours__sample")),
        ctaLinks: [...document.querySelectorAll(".cta a")].filter(vis).map((a) => a.getAttribute("href")),
        footerDemoLine: document.querySelector(".site-footer__disclosure").textContent,
      };
    })()`);
    const top = await rect("#faq"), bottom = await rect("footer.site-footer");
    const file = `sections-b-js-off-${vp.w}.png`;
    writeFileSync(join(OUT, file), await shotClip({ x: 0, y: top.y, width: vp.w, height: Math.ceil(bottom.y + bottom.height - top.y) }));
    writeFileSync(join(OUT, `status-js-off-${vp.w}.png`), await shotClip({ x: 0, y: 0, width: vp.w, height: vp.w >= 768 ? 36 : 32 }, 2));
    report.jsOff.push({ width: vp.w, file, openBefore: before, ...info });
  }
  await b.send("Emulation.setScriptExecutionDisabled", { value: false });
} finally {
  b.close();
}

// ---- checks ----
const at = (w) => report.viewports.find((v) => v.width === w);
const k = report.keyboard;
// Prompt 08 adds the FAQ search field before the four summaries (JS on; the Clear button shows only after typing).
const expectedStops = ["faq: input", "faq: summary", "faq: summary", "faq: summary", "faq: summary", "hours: a", "cta: a", "cta: a"];
const checks = [
  ["no horizontal overflow at 390 / 768 / 1440", report.viewports.every((v) => !v.overflow)],
  ["contrast on rendered pixels (4.5:1; large text and graphics 3:1)", report.contrast.every((c) => c.worstRatio >= (c.large ? 3 : 4.5))],
  ["keyboard: 8 Tab stops in order (FAQ search field, 4 summaries, Hours phone, 2 CTA links)", JSON.stringify(k.newStops.map((s) => s.split(" ")[0] + " " + s.split(" ")[1])) === JSON.stringify(expectedStops)],
  ["keyboard: Space and Enter toggle a summary", k.toggle.startOpen === false && k.toggle.afterSpace === true && k.toggle.afterEnter === false],
  ["summaries at least 44px tall", k.summaryHeights.every((h) => h >= 44)],
  ["CTA 'Request an appointment' moves focus to #book", k.ctaFocus.id === "book" && k.bookInView],
  ["status line: allowed strings only, expected text per clock, CLS 0, one line, bar height unchanged", report.status.every((s) => s.ok)],
  ["JS off: static status line, all 4 answers reachable, Hours and CTA intact", report.jsOff.every((j) => j.status === STATIC && j.openBefore.join() === "true,false,false,false" && j.faqOpenAfterClicks.every(Boolean) && j.answersVisible === 4 && j.hoursRows === 5 && j.phoneLink === "tel:+15075550177" && j.areaVisible && j.sampleLine && j.ctaLinks.join() === "#book,tel:+15075550177")],
  ["service-area labels inside the drawing, 12px, at every width", report.viewports.every((v) => v.detail.areaLabelsInside && v.detail.areaLabelFontPx === "12px")],
  ["desktop 1440 heights within 4px of Figma", at(1440).sections.every((s) => Math.abs(s.diff) <= 4)],
  ["forced failure (QA_FORCE_FAIL=sections-b)", process.env.QA_FORCE_FAIL !== "sections-b"],
];

writeFileSync(join(OUT, "sections-b-report.json"), JSON.stringify({ ...report, checks }, null, 2));
const md = [
  `# Prompt 04 QA (FAQ, Hours, CTA band, footer, live status line), ${report.date}`,
  "", "## Viewports (scrollWidth / innerWidth; heights in CSS px, Figma in brackets, difference after)",
  ...report.viewports.flatMap((v) => [
    `- ${v.width}: ${v.scrollWidth}/${v.innerWidth}${v.overflow ? " OVERFLOW" : ""}`,
    ...v.sections.map((s) => `  - ${s.id}: ${s.height}${s.figma ? ` [${s.figma}] ${s.diff >= 0 ? "+" : ""}${s.diff}` : " (no frame at this width)"} (${s.file}${s.compare ? `, ${s.compare}` : ""})`),
    `  - detail: ${JSON.stringify(v.detail)}`,
  ]),
  "", "## Contrast on rendered pixels (1440, device scale 2)",
  ...report.contrast.map((c) => `- ${c.selector} (${c.note}${c.large ? ", large/graphic" : ""}): text ${c.text} on ${c.background} = ${c.worstRatio}:1`),
  "", "## Keyboard (1440)",
  `- new Tab stops: ${k.newStops.join(" | ")}`,
  `- toggle (second item): start open ${k.toggle.startOpen}, after Space ${k.toggle.afterSpace}, after Enter ${k.toggle.afterEnter}`,
  `- summary in the accessibility tree: ${JSON.stringify(k.summaryRole)}`,
  `- summary heights: ${k.summaryHeights.join(", ")} px`,
  `- Enter on "Request an appointment": focus ${k.ctaFocus.tag}#${k.ctaFocus.id}, card in view ${k.bookInView}`,
  "- full walk:", ...k.stops.map((t, i) => `  ${i + 1}. ${t}`),
  "", "## Live status line",
  ...report.status.map((s) => `- ${s.width}px, ${s.clock}: "${s.text}" (${s.state}, dot ${s.dot}), CLS ${s.cls.toFixed(4)}, bar ${s.barHeight}px, lines ${s.lines}, right edge ${s.right}px, truncated ${s.truncated}${s.ok ? "" : "  FAIL"}`),
  "- captures: status-open-390.png, status-closed-390.png, status-js-off-390.png, status-js-off-1440.png",
  "", "## JS off", ...report.jsOff.map((j) => `- ${j.width}: ${JSON.stringify(j)}`),
  "", "## Checks", ...checks.map(([n, ok]) => `- ${ok ? "ok" : "FAIL"}: ${n}`),
].join("\n");
writeFileSync(join(OUT, "sections-b-report.md"), md);
console.log(md);
if (checks.some(([, ok]) => !ok)) process.exitCode = 1;
