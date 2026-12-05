// Prompt 05 QA: hero draw-in, stat count-up, "How it works" rail fill, service-cell corner mark.
// No npm dependencies (Node 22+). Run with the site up: `npm run worker:dev`, then `npm run qa:motion`.
//   node scripts/qa-motion.mjs --baseline   capture the pre-motion hero and the hero inputs' accessible names
//                                          (run once on the static build, before the motion change)
// Output (brief folder qa/): motion-*.png, motion-report.json, motion-report.md.
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { launch, sleep } from "./lib/cdp.mjs";
import { decodePng } from "./lib/pixels.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const OUT = process.env.QA_DIR ?? "../brief/qa";
const BASELINE = process.argv.includes("--baseline");
const VPS = [
  { w: 390, h: 844, mobile: true },
  { w: 1440, h: 900, mobile: false },
];
const TIMES = [0, 0.4, 0.9, 1.4, 2.0];
// Elements the draw-in animates; in every final, reduced-motion and JS-off state they must be fully shown.
const ANIMATED = [".hero", ".hero__eyebrow", ".hero__title", ".hero__sub", ".hero__car", ".hero__dims", ".wo"];

const b = await launch({ port: 9351 });
await b.send("Accessibility.enable");
const rect = (sel) => b.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + scrollY, width: r.width, height: r.height }; })()`);
const hideFixed = () => b.evaluate(`(() => { const s = document.createElement("style"); s.textContent = ".callbar{display:none!important}"; document.head.append(s); return true; })()`);
const shotClip = async (clip, scale = 1) => Buffer.from((await b.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...clip, scale } })).data, "base64");
const heroClip = async (w) => { const h = await rect(".hero"); return { x: 0, y: 0, width: w, height: Math.ceil(h.y + h.height) }; };
// Hero captures use a viewport tall enough for the whole hero (HERO_H; nothing in the layout depends on the viewport
// height) and a plain viewport screenshot. Headless Chrome's captureBeyondViewport re-render dropped the hero text
// after its opacity animation had finished, although the page itself shows it (checked 2026-11-29: a viewport
// screenshot of the same moment has the text), so it is not used for hero frames.
const HERO_H = 1300;
const heroShot = async (w) => Buffer.from((await b.send("Page.captureScreenshot", { format: "png", clip: { ...(await heroClip(w)), scale: 1 } })).data, "base64");
const setReduced = (on) => b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: on ? "reduce" : "no-preference" }] });
const key = async (k, code, vk) => {
  await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk });
  await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
  await sleep(30);
};
/** Accessible role and name (Chrome's accessibility tree) of every radio in the work-order card. */
const heroInputNames = async () => {
  const out = [];
  const n = await b.evaluate(`document.querySelectorAll(".wo input[type=radio]").length`);
  for (let i = 0; i < n; i++) {
    const { result } = await b.send("Runtime.evaluate", { expression: `document.querySelectorAll(".wo input[type=radio]")[${i}]` });
    const meta = await b.evaluate(`(() => { const e = document.querySelectorAll(".wo input[type=radio]")[${i}]; return { name: e.name, value: e.value, firstInGroup: e === document.querySelector('.wo input[type=radio][name="' + e.name + '"]') }; })()`);
    const ax = await b.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false });
    const node = ax.nodes.find((x) => !x.ignored) ?? ax.nodes[0];
    out.push({ ...meta, role: node?.role?.value, accessibleName: node?.name?.value ?? "" });
  }
  return out;
};
/** Computed state of the animated elements: anything not fully shown is listed. */
const hiddenCheck = () => b.evaluate(`(() => {
  const sels = ${JSON.stringify(ANIMATED)};
  const bad = [];
  for (const s of sels) {
    const e = document.querySelector(s); if (!e) { bad.push(s + " missing"); continue; }
    for (const pseudo of s === ".hero" ? ["::before"] : [null]) {
      const cs = getComputedStyle(e, pseudo);
      const name = s + (pseudo ?? "");
      if (+cs.opacity !== 1) bad.push(name + " opacity " + cs.opacity);
      if (cs.transform !== "none") bad.push(name + " transform " + cs.transform);
      if (cs.clipPath !== "none") bad.push(name + " clip-path " + cs.clipPath);
      if (cs.visibility !== "visible") bad.push(name + " visibility " + cs.visibility);
    }
  }
  const rules = [...document.querySelectorAll(".step")].map((e) => getComputedStyle(e, "::before").transform);
  if (rules.some((t) => t !== "none")) bad.push("rail rules " + rules.join(" / "));
  const nums = [...document.querySelectorAll("[data-count]")].map((e) => [e.textContent.trim(), e.dataset.count]);
  if (nums.some(([t, v]) => t !== v)) bad.push("stat numbers " + JSON.stringify(nums));
  return { htmlClass: document.documentElement.className, running: document.getAnimations().filter((a) => a.playState === "running").length, bad };
})()`);

/** Poll a page expression until it is truthy (every 50 ms, up to timeoutMs). Returns the last value; never throws on
 *  timeout, so the check that follows reports the real state. Prompt 07: replaces fixed delays that flaked under load. */
const until = async (expression, timeoutMs = 4000) => {
  const end = Date.now() + timeoutMs;
  let v;
  do { v = await b.evaluate(expression); if (v) return v; await sleep(50); } while (Date.now() < end);
  return v;
};
/** The hero draw-in animations only (CSS animations named hdi-*): the form's state transitions are not counted. */
const HERO_ANIMS = `document.getAnimations().filter((a) => typeof a.animationName === "string" && a.animationName.startsWith("hdi-"))`;

const report = { date: new Date().toISOString(), timed: [], finalDiff: [], cls: [], countWidths: [], reduced: [], jsOff: [], rail: [], hover: null, tabs: null, names: null };

try {
  if (BASELINE) {
    const names = {};
    for (const vp of VPS) {
      await b.viewport({ ...vp, h: HERO_H });
      await setReduced(true);                       // static build has no motion anyway; keeps this stable later too
      await b.load(BASE + "/");
      await hideFixed();
      await sleep(80);
      writeFileSync(join(OUT, `motion-baseline-hero-${vp.w}.png`), await heroShot(vp.w));
      await b.viewport(vp);
      if (vp.w === 1440) names.before = await heroInputNames();
    }
    writeFileSync(join(OUT, "motion-baseline-names.json"), JSON.stringify(names, null, 2));
    console.log("Baseline written: motion-baseline-hero-390.png, motion-baseline-hero-1440.png, motion-baseline-names.json");
    console.log(JSON.stringify(names.before.filter((n) => n.firstInGroup), null, 2));
    process.exit(0);
  }

  // Never let the 3 s safety net snap a paused capture to the final state.
  await b.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__qaNoFailsafe = true;` });

  for (const vp of VPS) {
    await b.viewport({ ...vp, h: HERO_H });
    await setReduced(false);

    // 1. Timed captures: pause every animation, then seek them all to t (delays included).
    for (const t of TIMES) {
      await b.load(BASE + "/");
      // Wait until all seven hero animations exist (under load the style pass can land after the load event).
      await until(`${HERO_ANIMS}.length >= ${ANIMATED.length}`);
      const info = await b.evaluate(`(() => {
        const as = ${HERO_ANIMS};
        as.forEach((a) => { a.pause(); a.currentTime = ${t * 1000}; });
        const op = (s) => +getComputedStyle(document.querySelector(s)).opacity;
        return { animations: as.length, motionClass: document.documentElement.classList.contains("motion"),
          title: op(".hero__title"), car: getComputedStyle(document.querySelector(".hero__car")).clipPath, card: op(".wo") };
      })()`);
      await hideFixed();
      await sleep(80);
      const file = `motion-hero-${vp.w}-${t.toFixed(1)}s.png`;
      writeFileSync(join(OUT, file), await heroShot(vp.w));
      report.timed.push({ width: vp.w, t, file, ...info });
    }

    // 2. Final frame (motion played in real time) versus the pre-motion baseline.
    await b.load(BASE + "/");
    await sleep(2200);
    await hideFixed();
    await sleep(80);
    const finalFile = `motion-hero-${vp.w}-final.png`;
    const finalPng = await heroShot(vp.w);
    writeFileSync(join(OUT, finalFile), finalPng);
    const baseFile = join(OUT, `motion-baseline-hero-${vp.w}.png`);
    if (existsSync(baseFile)) {
      const A = decodePng(readFileSync(baseFile)), B = decodePng(finalPng);
      let diff = 0, strong = 0;
      if (A.w === B.w && A.h === B.h) {
        for (let y = 0; y < A.h; y++) for (let x = 0; x < A.w; x++) {
          const p = A.at(x, y), q = B.at(x, y);
          if (p !== q) {
            diff++;
            const d = Math.max(...[1, 3, 5].map((i) => Math.abs(parseInt(p.slice(i, i + 2), 16) - parseInt(q.slice(i, i + 2), 16))));
            if (d > 16) strong++;
          }
        }
      }
      report.finalDiff.push({ width: vp.w, size: `${B.w}x${B.h}`, baselineSize: `${A.w}x${A.h}`, differentPixels: A.w === B.w && A.h === B.h ? diff : null, over16: strong, file: finalFile });
    } else report.finalDiff.push({ width: vp.w, note: "no baseline (run --baseline on the static build first)" });
  }

  // 3. Layout shift with motion on (load, draw-in, scroll to the stats so they count, scroll to the rail).
  for (const vp of VPS) {
    await b.viewport(vp);
    await setReduced(false);
    await b.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__cls = 0; window.__shifts = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__cls += e.value; window.__shifts.push(e.value); } }).observe({ type: "layout-shift", buffered: true });` });
    await b.load(BASE + "/");
    // Sample the number widths every frame while they count.
    await b.evaluate(`(() => { window.__w = []; const nums = [...document.querySelectorAll("[data-count]")];
      const tick = () => { window.__w.push(nums.map((n) => [n.textContent.replace(/\\s+/g, ""), +n.getBoundingClientRect().width.toFixed(2), +n.parentElement.getBoundingClientRect().width.toFixed(2)])); if (window.__w.length < 240) requestAnimationFrame(tick); };
      requestAnimationFrame(tick); return true; })()`);
    await sleep(500);
    await b.evaluate(`document.querySelector(".stats").scrollIntoView({ block: "center" })`);
    await sleep(2200);
    await b.evaluate(`document.querySelector("#how-it-works").scrollIntoView({ block: "center" })`);
    await sleep(2000);
    const r = await b.evaluate(`({ cls: window.__cls, shifts: window.__shifts, w: window.__w })`);
    const per = [0, 1, 2, 3].map((i) => {
      const seen = new Map();
      for (const f of r.w) { const [txt, wid, fig] = f[i]; if (!seen.has(txt)) seen.set(txt, [wid, fig]); }
      const widths = [...seen.values()].map((v) => v[0]), figs = [...seen.values()].map((v) => v[1]);
      return { values: [...seen.keys()], widthMin: Math.min(...widths), widthMax: Math.max(...widths), figureMin: Math.min(...figs), figureMax: Math.max(...figs) };
    });
    report.cls.push({ width: vp.w, cls: r.cls, shifts: r.shifts });
    report.countWidths.push({ width: vp.w, nums: per });
  }

  // 4. Reduced motion and JS off: complete, nothing hidden.
  for (const mode of ["reduced", "jsOff"]) {
    if (mode === "jsOff") { await setReduced(false); await b.send("Emulation.setScriptExecutionDisabled", { value: true }); }
    else await setReduced(true);
    for (const vp of VPS) {
      await b.viewport(vp);
      await b.load(BASE + "/");
      const chk = await hiddenCheck();
      await hideFixed();
      const file = `motion-${mode === "reduced" ? "reduced" : "js-off"}-${vp.w}.png`;
      const stats = await rect(".stats");
      writeFileSync(join(OUT, file), await shotClip({ x: 0, y: 0, width: vp.w, height: Math.ceil(stats.y + stats.height) }));
      const procFile = `motion-${mode === "reduced" ? "reduced" : "js-off"}-rail-${vp.w}.png`;
      writeFileSync(join(OUT, procFile), await shotClip(await rect("#how-it-works")));
      report[mode].push({ width: vp.w, file, procFile, ...chk });
    }
    if (mode === "jsOff") await b.send("Emulation.setScriptExecutionDisabled", { value: false });
  }
  await setReduced(false);

  // 5. Rail fill: before (section below the fold), mid, after.
  for (const vp of VPS) {
    await b.viewport(vp);
    await b.load(BASE + "/");
    await hideFixed();
    const scales = () => b.evaluate(`[...document.querySelectorAll(".step")].map((e) => { const m = getComputedStyle(e, "::before").transform; return m === "none" ? 1 : +(new DOMMatrix(m).a.toFixed(2)); })`);
    const shots = [];
    const cap = async (label) => {
      const file = `motion-rail-${vp.w}-${label}.png`;
      writeFileSync(join(OUT, file), await shotClip(await rect("#how-it-works")));
      shots.push({ label, file, scaleX: await scales(), cls: await b.evaluate(`document.querySelector("#how-it-works").className`) });
    };
    await cap("before");
    await b.evaluate(`document.querySelector("#how-it-works").scrollIntoView({ block: "center" })`);
    await sleep(vp.w === 390 ? 450 : 500);
    await cap("mid");
    await sleep(1800);
    await cap("after");
    const steps = await b.evaluate(`[...document.querySelectorAll(".step")].map((e) => getComputedStyle(e).opacity)`);
    report.rail.push({ width: vp.w, shots, stepOpacity: steps });
  }

  // 6. Service cell: hover and focus-within (forced: the cells hold no focusable element), Tab stops.
  await b.viewport(VPS[1]);
  await b.load(BASE + "/");
  await hideFixed();
  await b.evaluate(`document.querySelector(".svc").scrollIntoView({ block: "center" })`);
  await sleep(200);
  const cell = await b.evaluate(`(() => { const r = document.querySelector(".svc").getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, sy: scrollY }; })()`);
  const cellBox = (s) => b.evaluate(`(() => { const e = document.querySelector(".svc"); const st = getComputedStyle(e, "::after"); const t = e.querySelector(".svc__title").getBoundingClientRect(); const c = e.getBoundingClientRect(); return { opacity: st.opacity, transform: st.transform, size: st.width + " x " + st.height, border: getComputedStyle(e).borderTopColor + " " + getComputedStyle(e).borderTopWidth, title: [t.x, t.y + scrollY].map((n) => +n.toFixed(2)), cell: [c.x, c.y + scrollY, c.width, c.height].map((n) => +n.toFixed(2)) }; })()`);
  const pad = 12;
  // The cell is in the viewport: plain screenshot (see HERO_H on captureBeyondViewport and finished transitions).
  const viewShot = async (clip, scale = 1) => Buffer.from((await b.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale } })).data, "base64");
  const clip = { x: cell.x - pad, y: cell.y + cell.sy - pad, width: cell.width + 2 * pad, height: cell.height + 2 * pad };
  const rest = await cellBox();
  writeFileSync(join(OUT, "motion-service-rest-1440.png"), await viewShot(clip, 2));
  // Re-read the cell's viewport position right before moving the pointer (a capture may have scrolled the page).
  const now = await b.evaluate(`(() => { const r = document.querySelector(".svc").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: now.x, y: now.y });
  const markOpacity = (v) => `getComputedStyle(document.querySelector(".svc"), "::after").opacity === "${v}"`;
  await until(markOpacity(1), 3000);     // the 150 ms transition has finished
  const hover = await cellBox();
  writeFileSync(join(OUT, "motion-service-hover-1440.png"), await viewShot(clip, 2));
  await b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  await until(markOpacity(0), 3000);
  await b.send("DOM.enable"); await b.send("CSS.enable");
  const { root } = await b.send("DOM.getDocument", { depth: 1 });
  const { nodeId } = await b.send("DOM.querySelector", { nodeId: root.nodeId, selector: ".svc" });
  await b.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["focus-within"] });
  await until(markOpacity(1), 3000);
  const focus = await cellBox();
  writeFileSync(join(OUT, "motion-service-focus-within-1440.png"), await viewShot(clip, 2));
  await b.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
  report.hover = { rest, hover, focus, focusableInServices: await b.evaluate(`document.querySelectorAll("#services a, #services button, #services input, #services select, #services textarea, #services [tabindex], #services summary").length`) };

  // Full Tab walk (1440): same count as Prompt 04 (19 stops) means no stop was added.
  await b.load(BASE + "/");
  const stops = [];
  for (let i = 0; i < 60; i++) {
    await key("Tab", "Tab", 9);
    const s = await b.evaluate(`(() => { const e = document.activeElement; const sec = e.closest("section, header, footer, nav")?.id || e.closest("section, header, footer, nav")?.tagName.toLowerCase() || "page"; return { sec, tag: e.tagName.toLowerCase(), footer: !!e.closest("footer") }; })()`);
    stops.push(s);
    if (s.footer && s.tag === "a") break;
  }
  report.tabs = { count: stops.length, inServices: stops.filter((s) => s.sec === "services").length, inProcess: stops.filter((s) => s.sec === "how-it-works").length, inStats: stops.filter((s) => s.sec === "stats").length };

  // 7. Accessible names of the work-order radios, after.
  const before = existsSync(join(OUT, "motion-baseline-names.json")) ? JSON.parse(readFileSync(join(OUT, "motion-baseline-names.json"), "utf8")).before : null;
  report.names = { before, after: await heroInputNames() };
} finally {
  b.close();
}

writeFileSync(join(OUT, "motion-report.json"), JSON.stringify(report, null, 2));
const nm = (list) => list ? list.filter((n) => n.firstInGroup).map((n) => `${n.name}: ${n.role} "${n.accessibleName}"`).join("; ") : "n/a";
const md = [
  `# Prompt 05 QA (motion), ${report.date}`,
  "", "## Hero draw-in, seeked captures (all animations paused at t)",
  ...report.timed.map((t) => `- ${t.width}px ${t.t.toFixed(1)} s: animations ${t.animations}, H1 opacity ${t.title}, car clip ${t.car}, card opacity ${t.card} (${t.file})`),
  "", "## Final frame versus the pre-motion baseline",
  ...report.finalDiff.map((d) => d.note ? `- ${d.width}px: ${d.note}` : `- ${d.width}px: ${d.size} (baseline ${d.baselineSize}), ${d.differentPixels} pixels differ, ${d.over16} by more than 16/255 (${d.file})`),
  "", "## Layout shift with motion on (load, draw-in, count-up, rail fill)",
  ...report.cls.map((c) => `- ${c.width}px: CLS ${c.cls.toFixed(4)} (${c.shifts.length} shift entries)`),
  "", "## Count-up widths (CSS px, every distinct value seen; number box and number + unit box)",
  ...report.countWidths.flatMap((c) => c.nums.map((n, i) => `- ${c.width}px stat ${i + 1}: values ${n.values.join(" > ")}; number ${n.widthMin} to ${n.widthMax}; figure ${n.figureMin} to ${n.figureMax}`)),
  "", "## Reduced motion",
  ...report.reduced.map((r) => `- ${r.width}px: html "${r.htmlClass}", running animations ${r.running}, not fully shown: ${r.bad.length ? r.bad.join("; ") : "none"} (${r.file}, ${r.procFile})`),
  "", "## JS off",
  ...report.jsOff.map((r) => `- ${r.width}px: html "${r.htmlClass}", running animations ${r.running}, not fully shown: ${r.bad.length ? r.bad.join("; ") : "none"} (${r.file}, ${r.procFile})`),
  "", "## Rail fill (scaleX of the four rules)",
  ...report.rail.flatMap((r) => [...r.shots.map((s) => `- ${r.width}px ${s.label}: ${s.scaleX.join(" / ")} [${s.cls}] (${s.file})`), `- ${r.width}px step opacity: ${r.stepOpacity.join(" / ")}`]),
  "", "## Service cell corner mark (1440, first cell)",
  `- rest: opacity ${report.hover.rest.opacity}, ${report.hover.rest.transform}; title at ${report.hover.rest.title}; border ${report.hover.rest.border}`,
  `- hover: opacity ${report.hover.hover.opacity}, ${report.hover.hover.transform}, ${report.hover.hover.size}; title at ${report.hover.hover.title}; border ${report.hover.hover.border}`,
  `- focus-within (forced): opacity ${report.hover.focus.opacity}, ${report.hover.focus.transform}; title at ${report.hover.focus.title}`,
  `- focusable elements in #services: ${report.hover.focusableInServices}; Tab walk: ${report.tabs.count} stops (Prompt 04: 19; Prompt 07: 20, Continue enabled; Prompt 08: 21, FAQ search field), in services ${report.tabs.inServices}, in stats ${report.tabs.inStats}, in how-it-works ${report.tabs.inProcess}`,
  "", "## Work-order radios, accessible names (first radio of each group = the three Tab stops)",
  `- before: ${nm(report.names.before)}`, `- after: ${nm(report.names.after)}`,
  `- after, all radios: ${report.names.after.map((n) => `"${n.accessibleName}"`).join(", ")}`,
].join("\n");
writeFileSync(join(OUT, "motion-report.md"), md);
console.log(md);

const at = (w, t) => report.timed.find((x) => x.width === w && x.t === t);
const checks = [
  ["draw-in runs: all 7 hero animations present with motion allowed", report.timed.every((t) => t.motionClass && t.animations === 7)],
  ["car wipe: clipped at 0.9 s, open by 1.4 s", /inset\(0(px)? 100%/.test(at(390, 0.9).car) && /inset\(0(px)? 100%/.test(at(1440, 0.9).car) && [390, 1440].every((w) => !/100%/.test(at(w, 1.4).car))],
  ["phone H1 never faded (opacity 1 at every capture)", TIMES.every((t) => at(390, t).title === 1)],
  ["desktop H1 shown from 0.4 s on (hidden at most 0.4 s)", TIMES.filter((t) => t >= 0.9).every((t) => at(1440, t).title === 1) && at(1440, 0.4).title === 0],
  ["final frame matches the static build (no pixel over 16/255)", report.finalDiff.every((d) => d.over16 === 0)],
  ["CLS 0 with motion on at 390 and 1440", report.cls.every((c) => c.cls < 0.0001)],
  // Number box: sub-pixel text measurement may vary by a few hundredths; the figure box (number + unit) must not move.
  ["count-up keeps every number width", report.countWidths.every((c) => c.nums.every((n) => n.widthMax - n.widthMin < 0.05 && n.figureMax - n.figureMin < 0.01))],
  ["reduced motion: complete, nothing hidden", report.reduced.every((r) => !r.bad.length && !/\bmotion\b/.test(r.htmlClass))],
  ["JS off: complete, nothing hidden", report.jsOff.every((r) => !r.bad.length)],
  ["rail: empty before, full after", report.rail.every((r) => r.shots[0].scaleX.every((s) => s === 0) && r.shots[2].scaleX.every((s) => s === 1))],
  ["corner mark shows on hover and focus-within, text does not move", report.hover.hover.opacity === "1" && report.hover.focus.opacity === "1" && report.hover.rest.opacity === "0" && JSON.stringify(report.hover.rest.title) === JSON.stringify(report.hover.hover.title) && JSON.stringify(report.hover.rest.cell) === JSON.stringify(report.hover.hover.cell)],
  // 20 since Prompt 07 (the enabled "Continue to your details" button), 21 since Prompt 08 (the FAQ search field; its
  // Clear button only appears once something is typed).
  ["no Tab stops added (21 with Continue and the FAQ search field, none in services)", report.tabs.count === 21 && report.tabs.inServices === 0],
  ["every work-order radio has an accessible name", report.names.after.every((n) => n.accessibleName.trim())],
  ["forced failure (QA_FORCE_FAIL=motion)", process.env.QA_FORCE_FAIL !== "motion"],
];
for (const [name, ok] of checks) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
if (checks.some(([, ok]) => !ok)) process.exitCode = 1;
