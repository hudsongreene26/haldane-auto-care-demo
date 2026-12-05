// Prompt 02 QA: hero + stats at 390 / 768 / 1440 (device-metrics emulation), section heights versus Figma,
// JS-off captures, a keyboard walk through the work-order card, CLS, and contrast measured on rendered pixels.
// No npm dependencies (Node 22+). Run with the site up: `npm run worker:dev`, then `npm run qa:hero`.
// Output: qa/hero-*.png, qa/hero-report.json, qa/hero-report.md in the brief folder.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch, sleep } from "./lib/cdp.mjs";
import { decodePng, measure } from "./lib/pixels.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const OUT = process.env.QA_DIR ?? "../brief/qa";
const FIGMA = {
  390: { hero: 1170, stats: 285, frames: "hero 4:19, stats 4:130" },
  1440: { hero: 1111, stats: 190, frames: "hero 2:3, stats 3:16" },
};
const VIEWPORTS = [
  { w: 390, h: 844, mobile: true },
  { w: 768, h: 1024, mobile: false },
  { w: 1440, h: 900, mobile: false },
];

const b = await launch({ port: 9345 });
// Since Prompt 05 the hero draws itself in. This script checks the static, final state (heights, contrast, keyboard,
// JS off), so it runs with prefers-reduced-motion: reduce, which renders that state at once. Motion, its timing and
// its layout shift are checked by qa-motion.mjs.
await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
const report = { date: new Date().toISOString(), viewports: [], contrast: [], keyboard: null, cls: null, jsOff: [] };
const rect = (sel) => b.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + scrollY, width: r.width, height: r.height }; })()`);
// Fixed elements (the phone call bar) render at their viewport spot inside a tall clip, so section captures hide
// them; home-390-viewport.png from qa:capture shows the bar in place.
const hideFixed = () => b.evaluate(`(() => { const s = document.createElement("style"); s.textContent = ".callbar{display:none!important}"; document.head.append(s); return true; })()`);
const shotClip = async (clip, scale = 1) => Buffer.from((await b.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...clip, scale } })).data, "base64");

try {
  // 1. Viewports: hero + stats captures, heights, overflow.
  for (const vp of VIEWPORTS) {
    await b.viewport(vp);
    await b.load(BASE + "/");
    const hero = await rect(".hero"), stats = await rect(".stats"), card = await rect(".wo");
    const m = await b.evaluate(`({ scrollWidth: document.documentElement.scrollWidth, innerWidth: innerWidth })`);
    const file = `hero-stats-${vp.w}.png`;
    await hideFixed();
    writeFileSync(join(OUT, file), await shotClip({ x: 0, y: 0, width: vp.w, height: Math.ceil(stats.y + stats.height) }));
    const fig = FIGMA[vp.w];
    report.viewports.push({
      width: vp.w, ...m, overflow: m.scrollWidth > vp.w || m.innerWidth > vp.w,
      heroHeight: Math.round(hero.height), statsHeight: Math.round(stats.height), cardTop: Math.round(card.y), cardHeight: Math.round(card.height),
      figma: fig ?? null, file,
    });
  }

  // 2. Contrast on rendered pixels (1440, device scale 2 so glyph cores are solid).
  await b.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await b.load(BASE + "/");
  const targets = [
    [".hero__eyebrow", "orange #E07A1F, 12px mono on navy + grid"],
    [".hero__title", "on-navy #F4F7FA, 72px on navy + grid"],
    [".hero__sub", "steel #8FA3BA, 18px on navy + grid"],
    [".hero__dim--left", "steel #8FA3BA, 12px mono on navy + grid"],
    [".hero__dim--right", "steel #8FA3BA, 12px mono on navy + grid"],
    [".wo__ref", "ink on white"],
    [".wo__meta", "muted on white"],
    [".wo__step", "accent-text on white"],
    [".wo__month", "muted on white"],
    [".wo__fine", "muted on white"],
    [".stats__num", "navy on page"],
    [".stats__unit", "accent-text on page"],
    [".stats__label", "muted on page"],
    [".stats__note", "muted on page"],
    [".topbar .status", "on-navy on deep ink"],
  ];
  for (const [sel, note] of targets) {
    const r = await b.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const rg = document.createRange(); rg.selectNodeContents(e); const r = rg.getBoundingClientRect(); return { x: Math.floor(r.x), y: Math.floor(r.y + scrollY), width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()`);
    const png = decodePng(await shotClip(r, 2));
    report.contrast.push({ selector: sel, note, ...measure(png, 2) });
  }

  // 3. CLS during load (1440 and 390).
  report.cls = {};
  for (const vp of [VIEWPORTS[2], VIEWPORTS[0]]) {
    await b.viewport(vp);
    await b.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: "layout-shift", buffered: true });` });
    await b.load(BASE + "/");
    await sleep(2000);
    report.cls[vp.w] = await b.evaluate("window.__cls");
  }

  // 4. Keyboard walk (1440): Tab stops from the top of the page, then arrows inside each radio group.
  await b.viewport(VIEWPORTS[2]);
  await b.load(BASE + "/");
  const key = async (k, code, vk) => {
    await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk });
    await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
    await sleep(40);
  };
  const focused = () => b.evaluate(`(() => { const e = document.activeElement; if (!e || e === document.body) return "body";
    const lab = e.closest("label")?.innerText?.replace(/\\s+/g, " ").trim() || e.getAttribute("aria-label") || e.innerText?.replace(/\\s+/g, " ").trim() || e.value;
    const vis = getComputedStyle(e.matches("input") ? e.nextElementSibling ?? e : e).outlineStyle;
    return \`\${e.tagName.toLowerCase()}\${e.type ? "[" + e.type + (e.name ? " " + e.name : "") + "]" : ""} "\${lab}"\${e.checked ? " (checked)" : ""} outline:\${vis}\`; })()`);
  const tabs = [];
  for (let i = 0; i < 16; i++) { await key("Tab", "Tab", 9); tabs.push(await focused()); }
  const arrows = [];
  await b.evaluate(`document.querySelector('input[name="service"]').focus()`);
  for (let i = 0; i < 3; i++) { await key("ArrowRight", "ArrowRight", 39); arrows.push("concern ArrowRight -> " + await focused()); }
  await key("ArrowLeft", "ArrowLeft", 37); arrows.push("concern ArrowLeft -> " + await focused());
  await key("Tab", "Tab", 9); arrows.push("Tab -> " + await focused());
  await key("ArrowRight", "ArrowRight", 39); arrows.push("day ArrowRight -> " + await focused());
  await key("Tab", "Tab", 9); arrows.push("Tab -> " + await focused());
  await key("ArrowDown", "ArrowDown", 40); arrows.push("time ArrowDown -> " + await focused());
  await key("Tab", "Tab", 9); arrows.push("Tab -> " + await focused());
  const state = await b.evaluate(`({ service: document.querySelector('input[name="service"]:checked')?.value ?? null, day: document.querySelector('input[name="day"]:checked')?.value ?? null, time: document.querySelector('input[name="time"]:checked')?.value ?? null, submitDisabled: document.querySelector(".wo__button").disabled, days: [...document.querySelectorAll("[data-day-cell] input")].map((i) => i.value), month: document.querySelector("[data-wo-month]").textContent })`);
  writeFileSync(join(OUT, "hero-keyboard-focus-1440.png"), await shotClip(await rect(".wo")));
  report.keyboard = { tabs, arrows, state };

  // 5. JS off (390 and 1440).
  await b.send("Emulation.setScriptExecutionDisabled", { value: true });
  for (const vp of [VIEWPORTS[0], VIEWPORTS[2]]) {
    await b.viewport(vp);
    await b.load(BASE + "/");
    const stats = await rect(".stats");
    const file = `hero-stats-js-off-${vp.w}.png`;
    await hideFixed();
    writeFileSync(join(OUT, file), await shotClip({ x: 0, y: 0, width: vp.w, height: Math.ceil(stats.y + stats.height) }));
    const info = await b.evaluate(`({ htmlClass: document.documentElement.className, controlsVisible: document.querySelector(".wo__controls").getClientRects().length > 0, callMessage: getComputedStyle(document.querySelector(".wo__nojs")).display !== "none" ? document.querySelector(".wo__nojs").textContent.trim().replace(/\\s+/g, " ") : null, heroText: document.querySelector(".hero__title").innerText.replace(/\\s+/g, " "), statsVisible: getComputedStyle(document.querySelector(".stats")).display !== "none" })`);
    report.jsOff.push({ width: vp.w, file, ...info });
  }
  await b.send("Emulation.setScriptExecutionDisabled", { value: false });
} finally {
  b.close();
}

writeFileSync(join(OUT, "hero-report.json"), JSON.stringify(report, null, 2));
const md = [
  `# Prompt 02 QA (hero + stats), ${report.date}`,
  "", "## Viewports (scrollWidth / innerWidth, heights in CSS px; Figma heights in brackets)",
  ...report.viewports.map((v) => `- ${v.width}: ${v.scrollWidth}/${v.innerWidth}${v.overflow ? " OVERFLOW" : ""}; hero ${v.heroHeight}${v.figma ? ` [${v.figma.hero}]` : ""}, stats ${v.statsHeight}${v.figma ? ` [${v.figma.stats}]` : ""}, card top ${v.cardTop}, card ${v.cardHeight} tall (${v.file})`),
  "", "## Contrast on rendered pixels (1440, device scale 2)",
  ...report.contrast.map((c) => `- ${c.selector} (${c.note}): text ${c.text} on ${c.background} = ${c.ratio}:1${c.gridPixelsInBox ? `; grid pixels in box ${c.gridPixelsInBox}, touching glyphs ${c.gridPixelsTouchingGlyphs}, worst ${c.worstRatio}:1` : ""}`),
  "", `## CLS: ${Object.entries(report.cls).map(([w, v]) => `${w}px ${v.toFixed(4)}`).join(", ")}`,
  "", "## Keyboard (1440)", "Tab stops from the top:", ...report.keyboard.tabs.map((t, i) => `${i + 1}. ${t}`),
  "Arrows:", ...report.keyboard.arrows.map((a) => `- ${a}`), `State after: ${JSON.stringify(report.keyboard.state)}`,
  "", "## JS off", ...report.jsOff.map((j) => `- ${j.width}: html class "${j.htmlClass}", controls visible ${j.controlsVisible}, message "${j.callMessage}", H1 "${j.heroText}", stats visible ${j.statsVisible} (${j.file})`),
].join("\n");
writeFileSync(join(OUT, "hero-report.md"), md);
console.log(md);

// Pass/fail (used by `npm run qa:all`): exit code 1 when any check fails. QA_FORCE_FAIL=hero forces one failure
// (to prove the runner reports it).
const LARGE = new Set([".hero__title"]); // 72px display text: WCAG large-text threshold 3:1
const checks = [
  ["no horizontal overflow at 390 / 768 / 1440", report.viewports.every((v) => !v.overflow)],
  ["contrast on rendered pixels (4.5:1, large text 3:1)", report.contrast.every((c) => c.worstRatio >= (LARGE.has(c.selector) ? 3 : 4.5))],
  ["CLS 0 at 390 and 1440", Object.values(report.cls).every((v) => v < 0.001)],
  ["JS off: picker hidden, call message shown", report.jsOff.every((j) => !j.controlsVisible && j.callMessage)],
  ["forced failure (QA_FORCE_FAIL=hero)", process.env.QA_FORCE_FAIL !== "hero"],
];
const failed = checks.filter(([, ok]) => !ok);
for (const [name, ok] of checks) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
if (failed.length) process.exitCode = 1;
