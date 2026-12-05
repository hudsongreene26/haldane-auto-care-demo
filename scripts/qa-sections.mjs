// Prompt 03 QA: Services, How it works, About, Reviews.
// At 390 / 768 / 1440 (device-metrics emulation): each section's capture, height versus Figma, scrollWidth/innerWidth,
// and a side-by-side image with the Figma frame (qa/figma-<section>-*.png, saved from get_screenshot).
// Then: contrast on rendered pixels, keyboard walk (no new Tab stops expected), CLS while scrolling the page,
// JS-off captures, the About photo report, and a copy of reviews.json.
// No npm dependencies (Node 22+). Run with the site up (`npm run worker:dev`), then `npm run qa:sections`.
// Exit code 1 if any check fails. QA_FORCE_FAIL=sections forces one failure (to prove `qa:all` reports it).
import { copyFileSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch, sleep } from "./lib/cdp.mjs";
import { decodePng, measure } from "./lib/pixels.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const OUT = process.env.QA_DIR ?? "../brief/qa";

const SECTIONS = [
  { id: "services", figma: { 1440: [758, "figma-services-desktop-3-39.png"], 390: [1346, "figma-services-phone-4-155.png"] } },
  { id: "how-it-works", figma: { 1440: [448, "figma-process-desktop-3-76.png"], 390: [770, "figma-process-phone-4-183.png"] } },
  { id: "about", figma: { 1440: [908, "figma-about-desktop-21-52.png"], 390: [1283, "figma-about-phone-22-52.png"] } },
  { id: "reviews", figma: { 1440: [496, "figma-reviews-desktop-21-93.png"], 390: [950, "figma-reviews-phone-22-92.png"] } },
];
const VIEWPORTS = [
  { w: 390, h: 844, mobile: true },
  { w: 768, h: 1024, mobile: false },
  { w: 1440, h: 900, mobile: false },
];

const b = await launch({ port: 9346 });
// Static, final-state checks: reduced motion so the rail fill and the hero draw-in (Prompt 05) are complete at once.
await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
const report = { date: new Date().toISOString(), viewports: [], contrast: [], keyboard: null, cls: {}, jsOff: [], image: null };
const rect = (sel) => b.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + scrollY, width: r.width, height: r.height }; })()`);
const hideFixed = () => b.evaluate(`(() => { const s = document.createElement("style"); s.textContent = ".callbar{display:none!important}"; document.head.append(s); return true; })()`);
const shotClip = async (clip, scale = 1) => Buffer.from((await b.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...clip, scale } })).data, "base64");

/** Side-by-side: build vs Figma, rendered by Chrome from data URLs (no image library needed). */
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
  // 1. Viewports: per-section captures, heights, overflow, comparisons.
  for (const vp of VIEWPORTS) {
    await b.viewport(vp);
    await b.load(BASE + "/", { allImages: true });
    await hideFixed();
    const m = await b.evaluate(`({ scrollWidth: document.documentElement.scrollWidth, innerWidth: innerWidth })`);
    const entry = { width: vp.w, ...m, overflow: m.scrollWidth > vp.w || m.innerWidth > vp.w, sections: [] };
    const shots = [];
    for (const s of SECTIONS) {
      const r = await rect("#" + s.id);
      const png = await shotClip({ x: 0, y: r.y, width: vp.w, height: Math.ceil(r.height) });
      const file = `sections-${s.id}-${vp.w}.png`;
      writeFileSync(join(OUT, file), png);
      const [figmaH, figmaFile] = s.figma[vp.w] ?? [null, null];
      entry.sections.push({ id: s.id, height: Math.round(r.height), figma: figmaH, diff: figmaH ? Math.round(r.height) - figmaH : null, file });
      if (figmaFile) shots.push([s.id, png, figmaFile]);
    }
    // Inner geometry worth comparing with the frames.
    entry.detail = await b.evaluate(`(() => {
      const h = (sel) => { const e = document.querySelector(sel); return e ? Math.round(e.getBoundingClientRect().height * 10) / 10 : null; };
      const all = (sel) => [...document.querySelectorAll(sel)].map((e) => Math.round(e.getBoundingClientRect().height));
      return { serviceCells: all(".svc"), steps: all(".step"), photoFrame: h(".photo__frame"), plan: h(".plan"), storyHeight: h(".about__story"), reviewCells: all(".review") };
    })()`);
    report.viewports.push(entry);
    for (const [id, png, figmaFile] of shots) {
      const f = await compare(png, figmaFile, `compare-${id}-${vp.w}.png`, vp.w);
      entry.sections.find((x) => x.id === id).compare = f;
    }
  }

  // 2. Contrast on rendered pixels (1440, device scale 2), first match of each selector.
  await b.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await b.load(BASE + "/", { allImages: true });
  await hideFixed();
  const targets = [
    ["#services .section-heading__eyebrow", "accent-text on page (12px mono)"],
    ["#services .section-heading__title", "ink on page (40px)"],
    [".svc__num", "accent-text numeral on white (12px mono)"],
    [".svc__title", "ink on white"],
    [".svc__desc", "muted on white"],
    [".svc__est", "navy on white (SAMPLE estimate, 12px mono)"],
    ["#how-it-works .section-heading__eyebrow", "orange on navy (12px mono)"],
    ["#how-it-works .section-heading__title", "on-navy on navy (40px)"],
    [".step__num", "on-navy numeral on navy (48px mono)"],
    [".step__title", "on-navy on navy"],
    [".step__text", "steel on navy"],
    ["#about .section-heading__eyebrow", "accent-text on page"],
    [".about__lead", "ink on page"],
    [".about__note", "muted on page"],
    [".specs__key", "muted on page (12px mono)"],
    [".specs__value", "ink on page"],
    [".photo__caption", "muted on page (SAMPLE caption, 12px mono)"],
    [".plan__head", "muted on white (12px mono)"],
    [".plan__label--bay", "muted on white (12px mono)"],
    [".plan__label--room", "muted on white (12px mono)"],
    [".plan__dimlabel", "accent-text on white (12px mono)"],
    ["#reviews .section-heading__eyebrow", "accent-text on white"],
    ["#reviews .section-heading__note", "muted on white (12px mono)"],
    [".review__tag", "accent-text SAMPLE tag on page (12px mono)"],
    [".review__quote", "ink on page"],
    [".review__who", "muted on page (12px mono)"],
  ];
  for (const [sel, note] of targets) {
    const r = await b.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const rg = document.createRange(); rg.selectNodeContents(e); const r = rg.getBoundingClientRect(); return { x: Math.floor(r.x), y: Math.floor(r.y + scrollY), width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()`);
    const png = decodePng(await shotClip(r, 2));
    const large = await b.evaluate(`(() => { const s = getComputedStyle(document.querySelector(${JSON.stringify(sel)})); const px = parseFloat(s.fontSize); return px >= 24 || (px >= 18.66 && +s.fontWeight >= 700); })()`);
    report.contrast.push({ selector: sel, note, large, ...measure(png, 2) });
  }

  // 3. CLS while loading and scrolling through the whole page (the lazy photo loads during the scroll).
  for (const vp of [VIEWPORTS[2], VIEWPORTS[0]]) {
    await b.viewport(vp);
    await b.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: "layout-shift", buffered: true });` });
    await b.load(BASE + "/");
    await b.evaluate(`(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 300) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } return true; })()`);
    await sleep(1200);
    report.cls[vp.w] = await b.evaluate("window.__cls");
  }

  // 4. Keyboard (1440): Tab through the page; no stop may land inside the four sections.
  await b.viewport(VIEWPORTS[2]);
  await b.load(BASE + "/");
  const focusables = await b.evaluate(`[${SECTIONS.map((s) => JSON.stringify("#" + s.id)).join(",")}].map((sel) => ({ section: sel, count: document.querySelector(sel).querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"]), [contenteditable]').length }))`);
  const stops = [];
  for (let i = 0; i < 40; i++) {
    await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await sleep(30);
    stops.push(await b.evaluate(`(() => { const e = document.activeElement; const sec = e.closest("section[id]")?.id ?? e.closest("header, footer, nav, aside")?.tagName.toLowerCase() ?? "page"; return sec + ": " + e.tagName.toLowerCase() + " " + JSON.stringify((e.getAttribute("aria-label") || e.innerText || e.value || "").replace(/\\s+/g, " ").trim().slice(0, 40)); })()`));
  }
  const inSections = stops.filter((s) => SECTIONS.some((x) => s.startsWith(x.id + ":")));
  report.keyboard = { focusablesInSections: focusables, tabStops: stops, stopsInSections: inSections.length };

  // 5. JS off (390 and 1440): the four sections, captions and SAMPLE labels present.
  await b.send("Emulation.setScriptExecutionDisabled", { value: true });
  for (const vp of [VIEWPORTS[0], VIEWPORTS[2]]) {
    await b.viewport(vp);
    await b.load(BASE + "/", { allImages: false });
    await hideFixed();
    await sleep(500);
    const top = await rect("#services"), bottom = await rect("#reviews");
    const file = `sections-js-off-${vp.w}.png`;
    writeFileSync(join(OUT, file), await shotClip({ x: 0, y: top.y, width: vp.w, height: Math.ceil(bottom.y + bottom.height - top.y) }));
    const info = await b.evaluate(`(() => {
      const vis = (e) => !!e && getComputedStyle(e).display !== "none" && getComputedStyle(e).visibility !== "hidden" && e.getBoundingClientRect().height > 0;
      const img = document.querySelector(".photo__img");
      return {
        htmlClass: document.documentElement.className,
        services: document.querySelectorAll(".svc").length, icons: document.querySelectorAll(".svc__svg").length,
        estimatesWithSample: [...document.querySelectorAll(".svc__est")].filter((e) => vis(e) && e.textContent.includes("(SAMPLE)")).length,
        steps: document.querySelectorAll(".step").length,
        captionVisible: vis(document.querySelector(".photo__caption")), caption: document.querySelector(".photo__caption").textContent,
        photoLoaded: img.complete && img.naturalWidth > 0, photoCurrentSrc: img.currentSrc.split("/").pop(),
        planVisible: vis(document.querySelector(".plan")),
        sampleTags: [...document.querySelectorAll(".review__tag")].filter(vis).length,
        reviewsNote: vis(document.querySelector("#reviews .section-heading__note")),
      };
    })()`);
    report.jsOff.push({ width: vp.w, file, ...info });
  }
  await b.send("Emulation.setScriptExecutionDisabled", { value: false });

  // 6. Image report: the chosen source per viewport and density, rendered box, and the built files.
  // Cache off, so Chrome cannot reuse a larger candidate fetched earlier; native lazy loading left alone
  // (the photo is scrolled into view and awaited). `natural` is the density-corrected size Chrome reports.
  report.image = { perViewport: [] };
  await b.send("Network.enable");
  await b.send("Network.setCacheDisabled", { cacheDisabled: true });
  for (const vp of VIEWPORTS) {
    for (const dpr of [1, 2]) {
      await b.send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: vp.h, deviceScaleFactor: dpr, mobile: vp.mobile });
      await b.load(BASE + "/");
      const beforeScroll = await b.evaluate(`(() => { const i = document.querySelector(".photo__img"); return i.complete && i.naturalWidth > 0; })()`);
      await b.evaluate(`(async () => { const i = document.querySelector(".photo__img"); i.scrollIntoView(); if (!i.complete || !i.naturalWidth) await new Promise((r) => { i.onload = i.onerror = r; }); return true; })()`);
      report.image.perViewport.push({ width: vp.w, dpr, loadedBeforeScroll: beforeScroll, ...(await b.evaluate(`(() => { const i = document.querySelector(".photo__img"); const r = i.getBoundingClientRect();
        const file = i.currentSrc.split("/").pop(); const w = +(document.querySelector("picture source").srcset.split(", ").concat(i.srcset.split(", ")).find((c) => c.includes(file))?.split(" ")[1]?.replace("w", "") || 0);
        return { currentSrc: file, candidateWidth: w, rendered: Math.round(r.width) + "x" + Math.round(r.height), attrs: i.getAttribute("width") + "x" + i.getAttribute("height"), loading: i.getAttribute("loading"), alt: i.alt }; })()`)) });
    }
  }
} finally {
  b.close();
}

// Built image files (dist) and the original.
const dist = new URL("../dist/_astro/", import.meta.url);
const orig = new URL("../src/assets/about-shop-bay.jpg", import.meta.url);
const imgFiles = readdirSync(dist).filter((f) => f.startsWith("about-shop-bay"));
const htmlOut = readFileSync(new URL("../dist/index.html", import.meta.url), "utf8");
const srcsetWidths = (type) => (htmlOut.match(new RegExp(`${type === "webp" ? '<source srcset="' : 'srcset="'}([^"]+)"[^>]*${type === "webp" ? 'type="image/webp"' : ""}`)) ?? [, ""])[1];
report.image.original = { file: "src/assets/about-shop-bay.jpg", bytes: statSync(orig).size, dimensions: "1152x928" };
report.image.outputs = imgFiles.map((f) => ({ file: f, bytes: statSync(new URL(f, dist)).size, width: +(htmlOut.match(new RegExp(`/_astro/${f.replace(/[.]/g, "[.]")} (\\d+)w`)) ?? [, 0])[1] })).sort((a, b) => a.file.localeCompare(b.file));
report.image.webpSrcset = srcsetWidths("webp");

// Copy of the reviews data (proof the labels are in the source).
copyFileSync(new URL("../src/data/reviews.json", import.meta.url), join(OUT, "reviews.json"));

// ---- checks ----
const at = (w) => report.viewports.find((v) => v.width === w);
const checks = [
  ["no horizontal overflow at 390 / 768 / 1440", report.viewports.every((v) => !v.overflow)],
  ["contrast on rendered pixels (4.5:1; large text 3:1)", report.contrast.every((c) => c.worstRatio >= (c.large ? 3 : 4.5))],
  ["no Tab stops inside the four sections", report.keyboard.stopsInSections === 0 && report.keyboard.focusablesInSections.every((f) => f.count === 0)],
  ["CLS 0 while scrolling at 390 and 1440", Object.values(report.cls).every((v) => v < 0.001)],
  ["JS off: sections complete, caption and SAMPLE labels visible", report.jsOff.every((j) => j.services === 6 && j.icons === 6 && j.estimatesWithSample === 6 && j.steps === 4 && j.captionVisible && j.caption === "SAMPLE IMAGE (AI-GENERATED STAND-IN, NOT THE SHOP)" && j.planVisible && j.sampleTags === 3 && j.reviewsNote)],
  ["photo: WebP chosen, lazy, width/height set, alt present", report.image.perViewport.every((p) => p.currentSrc.endsWith(".webp") && p.loading === "lazy" && p.attrs !== "nullxnull" && p.alt)],
  ["desktop 1440 heights within 4px of Figma", at(1440).sections.every((s) => Math.abs(s.diff) <= 4)],
  ["forced failure (QA_FORCE_FAIL=sections)", process.env.QA_FORCE_FAIL !== "sections"],
];

writeFileSync(join(OUT, "sections-report.json"), JSON.stringify({ ...report, checks }, null, 2));
const md = [
  `# Prompt 03 QA (Services, How it works, About, Reviews), ${report.date}`,
  "", "## Viewports (scrollWidth / innerWidth; section heights in CSS px, Figma in brackets, difference after)",
  ...report.viewports.flatMap((v) => [
    `- ${v.width}: ${v.scrollWidth}/${v.innerWidth}${v.overflow ? " OVERFLOW" : ""}`,
    ...v.sections.map((s) => `  - ${s.id}: ${s.height}${s.figma ? ` [${s.figma}] ${s.diff >= 0 ? "+" : ""}${s.diff}` : " (no frame at this width)"} (${s.file}${s.compare ? `, ${s.compare}` : ""})`),
    `  - detail: ${JSON.stringify(v.detail)}`,
  ]),
  "", "## Contrast on rendered pixels (1440, device scale 2)",
  ...report.contrast.map((c) => `- ${c.selector} (${c.note}${c.large ? ", large" : ""}): text ${c.text} on ${c.background} = ${c.worstRatio}:1`),
  "", `## CLS while scrolling: ${Object.entries(report.cls).map(([w, v]) => `${w}px ${v.toFixed(4)}`).join(", ")}`,
  "", `## Keyboard (1440): focusable elements in the sections ${report.keyboard.focusablesInSections.map((f) => `${f.section} ${f.count}`).join(", ")}; Tab stops landing in them: ${report.keyboard.stopsInSections}`,
  ...report.keyboard.tabStops.map((t, i) => `${i + 1}. ${t}`),
  "", "## JS off", ...report.jsOff.map((j) => `- ${j.width}: ${JSON.stringify(j)}`),
  "", "## About photo",
  `- original ${report.image.original.file}: ${report.image.original.dimensions}, ${(report.image.original.bytes / 1024).toFixed(1)} KB`,
  ...report.image.outputs.map((o) => `- ${o.file}: ${o.width}w, ${(o.bytes / 1024).toFixed(1)} KB`),
  ...report.image.perViewport.map((p) => `- ${p.width}px @${p.dpr}x: ${p.currentSrc} (${p.candidateWidth}w candidate for a ${p.rendered} box, attrs ${p.attrs}, loading="${p.loading}", loaded before scrolling: ${p.loadedBeforeScroll})`),
  "", "## Checks", ...checks.map(([n, ok]) => `- ${ok ? "ok" : "FAIL"}: ${n}`),
].join("\n");
writeFileSync(join(OUT, "sections-report.md"), md);
console.log(md);
if (checks.some(([, ok]) => !ok)) process.exitCode = 1;
