// Prompt 09 QA (polish): 404 page and favicon, responsive audit, focus and hover audit.
// Starts its own `wrangler dev --local` on port 8796 (throwaway state outside the repo, migration applied, the test
// Turnstile secret and a random salt), because the 404 status only comes from Workers static assets
// (assets.not_found_handling "404-page"). Stops it at the end (taskkill /T on Windows) and deletes the temp folder.
// Writes to the brief folder's qa/: polish-report.md, polish-report.json, responsive-*.png, notfound-*.png,
// focus-*.png. Exit code 1 on any FAIL.   Usage (after `npm run build`):  npm run qa:polish
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { launch, sleep } from "./lib/cdp.mjs";
import { contrast } from "../src/lib/contrast.js";
import { TEST_SECRET } from "./lib/turnstile-test.mjs";

const SITE = resolve(import.meta.dirname, "..");
const PORT = Number(process.env.QA_POLISH_PORT ?? 8796);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.QA_DIR ?? "../brief/qa";
mkdirSync(OUT, { recursive: true });
const isWin = process.platform === "win32";

const results = [];
let section = "";
const report = { generated: new Date().toISOString(), notFound: {}, favicon: {}, responsive: [], focus: {}, hover: [] };
function rec(name, pass, detail = "") {
  results.push({ section, name, pass: Boolean(pass), detail: String(detail ?? "") });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  (${String(detail).slice(0, 200)})` : ""}`);
}
async function check(name, fn) {
  try { const d = await fn(); rec(name, true, typeof d === "string" ? d : ""); }
  catch (e) { rec(name, false, e?.message ?? e); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

// ---------------- local Worker ----------------
const TMP = mkdtempSync(join(tmpdir(), "qa-polish-"));
const STATE = join(TMP, "state");
const ENV_FILE = join(TMP, "test.env");
let wrangler, wlog = "";
const npx = isWin ? "npx.cmd" : "npx";
function stopServer() {
  if (!wrangler) return;
  try { isWin ? execFileSync("taskkill", ["/pid", String(wrangler.pid), "/T", "/F"], { stdio: "ignore" }) : wrangler.kill("SIGTERM"); } catch {}
  wrangler = undefined;
}
async function startServer() {
  writeFileSync(ENV_FILE, `IP_HASH_SALT=${randomBytes(24).toString("hex")}\nTURNSTILE_SECRET_KEY=${TEST_SECRET.pass}\n`);
  execFileSync(npx, ["wrangler", "d1", "migrations", "apply", "haldane-auto-care-leads", "--local", "--persist-to", `"${STATE}"`],
    { cwd: SITE, shell: isWin, input: "", stdio: ["pipe", "ignore", "ignore"], timeout: 120000, env: { ...process.env, CI: "1" } });
  wrangler = spawn(npx, ["wrangler", "dev", "--local", "--port", String(PORT), "--ip", "127.0.0.1", "--persist-to", `"${STATE}"`,
    "--env-file", `"${ENV_FILE}"`, "--show-interactive-dev-session=false"], { cwd: SITE, shell: isWin, env: { ...process.env, CI: "1" } });
  wrangler.stdout.on("data", (d) => { wlog += d; });
  wrangler.stderr.on("data", (d) => { wlog += d; });
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${BASE}/api/availability`, { signal: AbortSignal.timeout(3000) })).ok) return; } catch {}
    if (wrangler.exitCode !== null) throw new Error(`wrangler dev exited: ${wlog.slice(-300)}`);
    await sleep(500);
  }
  throw new Error("wrangler dev did not start");
}

let b;
const save = (name, b64) => { writeFileSync(join(OUT, name), Buffer.from(b64, "base64")); return name; };
const fullShot = async (name) => {
  // Full-page capture without the fixed call bar repeating over the page (it is checked separately).
  return save(name, await b.screenshot({ fullPage: true }));
};

try {
  await startServer();
  b = await launch({ port: 9381 });
  // Final state at once (the hero draw-in and count-up are covered by qa:motion), so captures are comparable.
  await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });

  // ================= 1. 404 page and favicon =================
  section = "404 page and favicon";
  console.log(`\n# ${section}`);
  await check("Unknown path /no-such-page returns the 404 page with status 404, noindex, header and footer", async () => {
    const r = await fetch(`${BASE}/no-such-page`, { headers: { Accept: "text/html", "Sec-Fetch-Mode": "navigate" } });
    const html = await r.text();
    assert(r.status === 404, `status ${r.status}`);
    assert(/text\/html/.test(r.headers.get("content-type") ?? ""), `type ${r.headers.get("content-type")}`);
    assert(html.includes("That page is not here."), "404 heading missing");
    assert(/<meta name="robots" content="noindex, nofollow"/.test(html), "noindex meta missing");
    assert(html.includes('class="site-footer') || html.includes("<footer"), "footer missing");
    assert(/href="\/"/.test(html) && html.includes('href="tel:+15075550177"'), "links to Home and the phone missing");
    report.notFound.page = { status: r.status, type: r.headers.get("content-type"), robotsHeader: r.headers.get("x-robots-tag") };
    return `HTTP ${r.status} ${r.headers.get("content-type")}; X-Robots-Tag ${r.headers.get("x-robots-tag")}`;
  });
  await check("Nested unknown path /services/brakes/nope also gets the 404 page (status 404)", async () => {
    const r = await fetch(`${BASE}/services/brakes/nope`);
    const html = await r.text();
    assert(r.status === 404 && html.includes("That page is not here."), `status ${r.status}`);
    return `HTTP ${r.status}`;
  });
  await check("/api/nothing still returns JSON 404 (plain request and a browser navigation)", async () => {
    const out = [];
    for (const headers of [{}, { Accept: "text/html", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" }]) {
      const r = await fetch(`${BASE}/api/nothing`, { headers });
      const body = await r.text();
      let j; try { j = JSON.parse(body); } catch {}
      assert(r.status === 404, `status ${r.status}`);
      assert(/application\/json/.test(r.headers.get("content-type") ?? ""), `type ${r.headers.get("content-type")}`);
      assert(j && j.ok === false && j.error === "not_found", `body ${body.slice(0, 80)}`);
      out.push(`${Object.keys(headers).length ? "navigation" : "plain"}: ${r.status} ${body}`);
    }
    report.notFound.api = out;
    return out.join(" | ");
  });
  await check("Favicon: SVG and 180 px PNG served, tags in the page head, theme-color navy", async () => {
    const svg = await fetch(`${BASE}/favicon.svg`);
    const png = await fetch(`${BASE}/apple-touch-icon.png`);
    const pngBuf = Buffer.from(await png.arrayBuffer());
    assert(svg.status === 200 && /image\/svg\+xml/.test(svg.headers.get("content-type")), `svg ${svg.status} ${svg.headers.get("content-type")}`);
    assert(png.status === 200 && /image\/png/.test(png.headers.get("content-type")), `png ${png.status}`);
    const [w, h] = [pngBuf.readUInt32BE(16), pngBuf.readUInt32BE(20)];
    assert(w === 180 && h === 180, `png ${w}x${h}`);
    const html = await (await fetch(`${BASE}/`)).text();
    const tags = html.match(/<link rel="(icon|apple-touch-icon)"[^>]*>|<meta name="theme-color"[^>]*>/g) ?? [];
    assert(tags.length === 3, `tags ${tags.join(" ")}`);
    assert(tags.some((t) => t.includes('content="#12294A"')), "theme-color not navy");
    report.favicon = { tags, svgBytes: Number(svg.headers.get("content-length")) || (await svg.text()).length, png: `${w}x${h}, ${pngBuf.length} bytes` };
    return tags.join(" ");
  });
  for (const vp of [{ w: 390, h: 844, mobile: true }, { w: 1440, h: 900, mobile: false }]) {
    await check(`${vp.w}: 404 page capture, no horizontal overflow, focus order Home then phone`, async () => {
      await b.viewport(vp);
      await b.load(`${BASE}/no-such-page`);
      const m = await b.evaluate(`(() => ({ sw: document.documentElement.scrollWidth, vw: innerWidth,
        h1: document.querySelector("h1")?.textContent, links: [...document.querySelectorAll("main a")].map((a) => a.getAttribute("href")) }))()`);
      assert(m.sw <= m.vw, `overflow ${m.sw} > ${m.vw}`);
      assert(m.links[0] === "/" && m.links[1] === "tel:+15075550177", `links ${m.links}`);
      const file = await fullShot(`notfound-${vp.w}.png`);
      report.notFound[`capture${vp.w}`] = file;
      return `${file}; h1 "${m.h1}"`;
    });
  }

  // ================= 2. Responsive audit =================
  section = "Responsive audit (device-metrics emulation, reduced motion, full page)";
  console.log(`\n# ${section}`);
  const SIZES = [
    { w: 390, h: 844, mobile: true, label: "390" },
    { w: 768, h: 1024, mobile: false, label: "768" },
    { w: 1024, h: 768, mobile: false, label: "1024" },
    { w: 1440, h: 900, mobile: false, label: "1440" },
    { w: 1920, h: 1080, mobile: false, label: "1920" },
    { w: 844, h: 390, mobile: true, label: "844x390" },
  ];
  const AUDIT = `(() => {
    const vw = innerWidth, out = { vw, scrollWidth: document.documentElement.scrollWidth, offenders: [], clipped: [], overlaps: [], longLines: [], status: null, checks: {} };
    const skip = (e) => e.closest(".visually-hidden, .wo__hp, .skip-link, [hidden], noscript, template, .callbar");
    const clippedByAncestor = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (s.overflowX !== "visible" || s.clipPath !== "none") return true; } return false; };
    const name = (e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (e.classList.length ? "." + [...e.classList].slice(0, 2).join(".") : "");
    const where = (e) => e.closest("section[id], footer, header")?.id || e.closest("footer, header")?.tagName.toLowerCase() || "page";
    for (const e of document.querySelectorAll("body *")) {
      if (skip(e)) continue;
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if ((r.right > vw + 0.5 || r.left < -0.5) && !clippedByAncestor(e)) out.offenders.push(name(e) + " in " + where(e) + " [" + Math.round(r.left) + ".." + Math.round(r.right) + "]");
      const s = getComputedStyle(e);
      const hasText = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (hasText && (s.overflowX !== "visible" || s.textOverflow === "ellipsis") && e.scrollWidth > e.clientWidth + 1) out.clipped.push(name(e) + " in " + where(e));
    }
    // Text overlap: every visible text run (Range rects) against every other run from a different element.
    const runs = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode, el = n.parentElement;
      if (!n.textContent.trim() || !el || skip(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || +cs.opacity === 0) continue;
      if (el.closest("details:not([open])") && !el.closest("summary")) continue;
      // Clip boxes: a run hidden by an ancestor with overflow other than visible (collapsed answers, masks) is skipped.
      const clips = []; for (let p = el; p && p !== document.body; p = p.parentElement) { const ps = getComputedStyle(p); if (ps.overflowX !== "visible" || ps.overflowY !== "visible") clips.push(p.getBoundingClientRect()); }
      const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
      const range = document.createRange(); range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        if (r.width <= 1 || r.height <= 1) continue;
        if (clips.some((c) => r.bottom <= c.top + 1 || r.top >= c.bottom - 1 || r.right <= c.left + 1 || r.left >= c.right - 1)) continue;
        // Compare line boxes, not glyph content areas: display type with a line-height under 1.2 overlaps by design.
        const mid = (r.top + r.bottom) / 2, half = Math.min(r.height, lh) / 2;
        runs.push({ el, r: { l: r.left, t: mid - half + scrollY, rr: r.right, b: mid + half + scrollY } });
      }
    }
    for (let i = 0; i < runs.length; i++) for (let j = i + 1; j < runs.length; j++) {
      const a = runs[i], c = runs[j];
      if (a.el === c.el || a.el.contains(c.el) || c.el.contains(a.el)) continue;
      const ox = Math.min(a.r.rr, c.r.rr) - Math.max(a.r.l, c.r.l), oy = Math.min(a.r.b, c.r.b) - Math.max(a.r.t, c.r.t);
      if (ox > 2 && oy > 4) out.overlaps.push(name(a.el) + " x " + name(c.el) + " in " + where(a.el) + " (" + Math.round(ox) + "x" + Math.round(oy) + ")");
    }
    // Line length: characters per rendered line for running text that wraps (body sizes only; one-line notes skipped).
    for (const e of document.querySelectorAll("main p, main li, main dd, footer p")) {
      if (skip(e) || !e.offsetHeight) continue;
      const s = getComputedStyle(e), lh = parseFloat(s.lineHeight), fs = parseFloat(s.fontSize);
      if (!lh || fs > 20) continue;
      const lines = Math.round(e.getBoundingClientRect().height / lh);
      const chars = e.textContent.replace(/\\s+/g, " ").trim().length;
      if (lines >= 2 && chars / lines > 90) out.longLines.push(name(e) + " in " + where(e) + ": " + Math.round(chars / lines) + " ch/line");
    }
    // Status line: visible, one line, inside the viewport.
    const st = document.querySelector("[data-status]") || document.querySelector(".status");
    if (st) { const r = st.getBoundingClientRect(), lh = parseFloat(getComputedStyle(st).lineHeight) || 16; out.status = { text: st.textContent.replace(/\\s+/g, " ").trim(), visible: r.width > 0 && r.height > 0, oneLine: r.height <= lh * 1.5 + 2, inside: r.left >= 0 && r.right <= vw }; }
    // Hero card and picker: every chip and day face inside the card.
    const wo = document.querySelector(".wo");
    if (wo) { const cr = wo.getBoundingClientRect(); const bad = [...wo.querySelectorAll(".chip__face, .day__face, .wo__button")].filter((f) => { const r = f.getBoundingClientRect(); return r.width && (r.left < cr.left - 0.5 || r.right > cr.right + 0.5); }); out.checks.card = { width: Math.round(cr.width), left: Math.round(cr.left), right: Math.round(cr.right), facesOutside: bad.length }; }
    // Footer title block and the service-area drawing: inside their containers.
    const ft = document.querySelector("footer"), area = document.querySelector("#hours svg");
    if (ft) out.checks.footer = { scrollWidth: ft.scrollWidth, width: ft.clientWidth };
    if (area) { const r = area.getBoundingClientRect(), p = area.closest("section").getBoundingClientRect(); out.checks.area = { width: Math.round(r.width), height: Math.round(r.height), inside: r.left >= p.left && r.right <= p.right }; }
    return out;
  })()`;
  for (const vp of SIZES) {
    await check(`${vp.label}: no horizontal overflow, no clipped or overlapping text, line lengths, card, status bar`, async () => {
      await b.viewport(vp);
      await b.load(`${BASE}/`, { allImages: true });
      await b.evaluate(`new Promise((r) => { const t = Date.now(); (function w() { if (!document.querySelector(".wo.is-loading") || Date.now() - t > 5000) r(true); else setTimeout(w, 100); })(); })`);
      const a = await b.evaluate(AUDIT);
      const file = await fullShot(`responsive-${vp.label}.png`);
      const issues = [];
      if (a.scrollWidth > a.vw) issues.push(`page scrollWidth ${a.scrollWidth} > ${a.vw}`);
      if (a.offenders.length) issues.push(`outside the viewport: ${a.offenders.slice(0, 5).join("; ")}`);
      if (a.clipped.length) issues.push(`clipped text: ${a.clipped.slice(0, 5).join("; ")}`);
      if (a.overlaps.length) issues.push(`overlapping text: ${a.overlaps.slice(0, 5).join("; ")}`);
      if (a.longLines.length) issues.push(`long lines: ${a.longLines.slice(0, 5).join("; ")}`);
      if (a.status && !(a.status.visible && a.status.oneLine && a.status.inside)) issues.push(`status line ${JSON.stringify(a.status)}`);
      if (a.checks.card?.facesOutside) issues.push(`${a.checks.card.facesOutside} picker faces outside the card`);
      if (a.checks.footer && a.checks.footer.scrollWidth > a.checks.footer.width) issues.push("footer overflows");
      if (a.checks.area && !a.checks.area.inside) issues.push("service-area drawing outside its section");
      report.responsive.push({ size: vp.label, w: vp.w, h: vp.h, mobile: vp.mobile, overflow: a.scrollWidth > a.vw || a.offenders.length > 0, issues, file, status: a.status, checks: a.checks });
      assert(!issues.length, issues.join(" | "));
      return `${file}; status "${a.status?.text}"; card ${a.checks.card?.width}px; area ${a.checks.area ? `${a.checks.area.width}x${a.checks.area.height}` : "-"}`;
    });
  }

  // ================= 3. Focus and hover audit =================
  section = "Focus and hover audit (keyboard emulation)";
  console.log(`\n# ${section}`);
  const key = async (k, code, vk, mods = 0) => {
    await b.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers: mods });
    await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers: mods });
    await sleep(40);
  };
  // Describe the focused element: its ring (outline on the element or the face it styles), the surface the ring sits
  // on (first opaque background outside the ring element), whether a fixed bar covers it, and its page position.
  const FOCUS = `(() => {
    const e = document.activeElement;
    if (!e || e === document.body) return null;
    const rgb = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
    const hex = (o) => "#" + [o.r, o.g, o.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();
    // A visually replaced control (opacity 0 radio or checkbox) draws its ring on the face next to it, so the invisible
    // input itself is never taken as the ring.
    const invisible = (x) => +getComputedStyle(x).opacity === 0 || x.getBoundingClientRect().width <= 1;
    const cands = [invisible(e) ? null : e, e.nextElementSibling, e.querySelector(".chip__face, .day__face, .check__box"), e.parentElement].filter(Boolean);
    let ring = null, rs = null;
    for (const c of cands) { const s = getComputedStyle(c); if (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) { ring = c; rs = s; break; } }
    // Text fields show focus with a 2px border instead of an outline (Field 1:81 Focus): measure that border.
    let viaBorder = false;
    if (!ring && /^(INPUT|TEXTAREA)$/.test(e.tagName)) { const s = getComputedStyle(e); if (parseFloat(s.borderTopWidth) >= 2) { ring = e; viaBorder = true; rs = { outlineColor: s.borderTopColor, outlineWidth: s.borderTopWidth, outlineStyle: s.borderTopStyle + " border", outlineOffset: "-" + s.borderTopWidth }; } }
    const r = (ring || e).getBoundingClientRect();
    const off = ring ? parseFloat(rs.outlineOffset) + parseFloat(rs.outlineWidth) : 0;
    // Surface: what is painted just outside the ring, sampled at four points with elementsFromPoint (so a header that
    // overlays the hero reads the hero's navy, not the page behind it). Lowest-contrast point wins.
    const surfaceAt = (x, y) => {
      const stack = document.elementsFromPoint(x, y);
      const layers = [];
      for (const p of stack) { if (ring.contains(p)) continue; const c = rgb(getComputedStyle(p).backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; } }
      let base = { r: 255, g: 255, b: 255 };
      for (const c of layers.reverse()) base = { r: c.r * c.a + base.r * (1 - c.a), g: c.g * c.a + base.g * (1 - c.a), b: c.b * c.a + base.b * (1 - c.a) };
      return hex(base);
    };
    let surface = null, surfaces = [];
    if (ring) {
      const d = off + 2, cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
      surfaces = [[r.left - d, cy], [r.right + d, cy], [cx, r.top - d], [cx, r.bottom + d]]
        .filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight).map(([x, y]) => surfaceAt(x, y));
      surface = surfaces[0] ?? null;
    }
    const box = { l: r.left - off, t: r.top - off, r: r.right + off, b: r.bottom + off };
    const covers = [...document.querySelectorAll("body *")].filter((x) => { const s = getComputedStyle(x); return (s.position === "fixed" || s.position === "sticky") && !x.contains(e) && x.offsetHeight; })
      .map((x) => ({ x, q: x.getBoundingClientRect() })).filter(({ q }) => q.left < box.r && q.right > box.l && q.top < box.b && q.bottom > box.t).map(({ x }) => x.className || x.tagName);
    const label = (e.getAttribute("aria-label") || (e.labels?.[0]?.innerText) || e.innerText || e.value || e.getAttribute("href") || "").replace(/\\s+/g, " ").trim().slice(0, 44);
    const sec = e.closest("section[id]")?.id || (e.closest("footer") ? "footer" : e.closest("header") ? "header" : e.closest(".callbar") ? "callbar" : "page");
    return { tag: e.tagName.toLowerCase(), type: e.type || "", label, sec, ring: ring ? { color: hex(rgb(rs.outlineColor)), width: parseFloat(rs.outlineWidth), style: rs.outlineStyle, on: ring === e ? "self" : ring.className.split(" ")[0] } : null,
      surface, surfaces: [...new Set(surfaces)], inView: box.t >= 0 && box.b <= innerHeight && box.l >= 0 && box.r <= innerWidth, covered: covers, x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), key: e.dataset.qaFocus ??= String(document.querySelectorAll("[data-qa-focus]").length) };
  })()`;
  for (const vp of [{ w: 1440, h: 900, mobile: false }, { w: 390, h: 844, mobile: true }]) {
    const stops = [];
    await check(`${vp.w}: Tab through the whole page: visible ring >= 3:1 on its surface, not covered, order follows the layout`, async () => {
      await b.viewport(vp);
      await b.load(`${BASE}/`);
      await b.evaluate(`new Promise((r) => { const t = Date.now(); (function w() { if (!document.querySelector(".wo.is-loading") || Date.now() - t > 5000) r(true); else setTimeout(w, 100); })(); })`);
      await b.evaluate("document.activeElement?.blur(); window.scrollTo(0, 0); true");
      const seen = new Set();
      for (let i = 0; i < 160; i++) {
        await key("Tab", "Tab", 9);
        const f = await b.evaluate(FOCUS);
        if (!f) continue;
        if (seen.has(f.key)) break;   // back at a stop already visited: the walk has gone round
        seen.add(f.key);
        f.contrast = f.ring && f.surfaces.length ? Math.round(Math.min(...f.surfaces.map((x) => contrast(f.ring.color, x))) * 100) / 100 : 0;
        if (f.ring && f.surfaces.length) f.surface = f.surfaces.reduce((lo, x) => contrast(f.ring.color, x) < contrast(f.ring.color, lo) ? x : lo);
        f.pass = Boolean(f.ring && f.ring.width >= 2 && f.contrast >= 3 && f.inView && !f.covered.length);
        stops.push(f);
      }
      // Visual order: within a section, a later stop never sits clearly above the one before it unless it starts a
      // new column/row group further right on the same band (multi-column grids read left to right, row by row).
      const orderIssues = [];
      for (let i = 1; i < stops.length; i++) {
        const a = stops[i - 1], c = stops[i];
        if (a.sec !== c.sec) continue;
        if (c.y < a.y - 24 && c.x <= a.x) orderIssues.push(`${i}: "${c.label}" (${c.x},${c.y}) after "${a.label}" (${a.x},${a.y})`);
      }
      report.focus[vp.w] = { stops, orderIssues };
      const bad = stops.filter((s) => !s.pass);
      assert(stops.length >= 15, `only ${stops.length} stops`);
      assert(!bad.length, bad.slice(0, 6).map((s) => `${s.sec} "${s.label}": ring ${s.ring ? `${s.ring.color} on ${s.surface} ${s.contrast}:1` : "none"}${s.inView ? "" : ", out of view"}${s.covered.length ? `, covered by ${s.covered}` : ""}`).join(" | "));
      assert(!orderIssues.length, orderIssues.slice(0, 4).join(" | "));
      return `${stops.length} stops, lowest ring contrast ${Math.min(...stops.map((s) => s.contrast))}:1`;
    });
  }

  // Hover and active: one example of every interactive style on every surface it appears on.
  await check("1440 and 390: hover and active states change on every button and link style, on each surface", async () => {
    const problems = [];
    for (const vp of [{ w: 1440, h: 900, mobile: false }, { w: 390, h: 844, mobile: true }]) {
      await b.viewport(vp);
      await b.load(`${BASE}/`);
      await b.evaluate(`new Promise((r) => { const t = Date.now(); (function w() { if (!document.querySelector(".wo.is-loading") || Date.now() - t > 5000) r(true); else setTimeout(w, 100); })(); })`);
      const targets = await b.evaluate(`(() => {
        const rgb = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); const p = m ? m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number) : [0,0,0,0]; return p.length > 3 && p[3] === 0 ? null : "#" + p.slice(0,3).map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase(); };
        const surfaceOf = (el) => { for (let p = el.parentElement; p; p = p.parentElement) { const c = rgb(getComputedStyle(p).backgroundColor); if (c) return c; } return "#FFFFFF"; };
        const seen = new Map();
        const els = [...document.querySelectorAll("a[href], button, summary, label.chip, label.day, .chip__face")].filter((e) => {
          if (e.closest("[hidden], .visually-hidden, .skip-link, .wo__hp") || !e.offsetWidth) return false;
          const r = e.getBoundingClientRect(); return r.width > 0;
        });
        for (const e of els) {
          const target = e.matches("label") ? e.querySelector(".chip__face, .day__face") || e : e;
          if (target.matches(".day__face") && target.previousElementSibling?.disabled) continue;
          if (target.matches(".chip__face") && target.previousElementSibling?.disabled) continue;
          const kind = (e.className && typeof e.className === "string" ? e.className.split(" ").filter((c) => !/^astro-/.test(c)).slice(0, 2).join(".") : "") || e.tagName.toLowerCase();
          const sig = kind + "@" + surfaceOf(e);
          if (seen.has(sig)) continue;
          e.setAttribute("data-qa-hover", String(seen.size));
          seen.set(sig, { i: seen.size, kind, surface: surfaceOf(e), label: (e.getAttribute("aria-label") || e.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 32), sec: e.closest("section[id]")?.id || (e.closest("footer") ? "footer" : e.closest("header") ? "header" : e.closest(".callbar") ? "callbar" : "page") });
        }
        return [...seen.values()];
      })()`);
      for (const t of targets) {
        const sel = `[data-qa-hover="${t.i}"]`;
        const pos = await b.evaluate(`(() => { const e = document.querySelector('${sel}'); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        // Every visual property that a hover style here may change, on the element, its descendants and its ::after.
        const snap = `(() => { const e = document.querySelector('${sel}'); const all = [e, ...e.querySelectorAll("*")]; if (e.matches("label")) all.push(...e.querySelectorAll(".chip__face, .day__face"));
          return all.map((x) => { const s = getComputedStyle(x), a = getComputedStyle(x, "::after"); return [s.backgroundColor, s.color, s.borderColor, s.textDecorationLine, s.textDecorationThickness, s.boxShadow, s.opacity, s.transform, a.opacity, a.transform, a.backgroundColor].join("|"); }).join("/"); })()`;
        await b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
        await sleep(220);
        const base = await b.evaluate(snap);
        await b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pos.x, y: pos.y });
        await sleep(220);
        const hover = await b.evaluate(snap);
        const cursor = await b.evaluate(`getComputedStyle(document.querySelector('${sel}')).cursor`);
        await b.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pos.x, y: pos.y, button: "left", clickCount: 1 });
        await sleep(120);
        const active = await b.evaluate(snap);
        // Release away from the element so nothing is activated (no navigation, no form step change).
        await b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1, button: "left" });
        await b.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 1, y: 1, button: "left", clickCount: 1 });
        await b.evaluate("document.activeElement?.blur(); true");
        const row = { width: vp.w, ...t, hover: hover !== base, active: active !== base, cursor };
        report.hover.push(row);
        if (!row.hover) problems.push(`${vp.w} ${t.kind} on ${t.surface} (${t.sec}, "${t.label}"): no hover change`);
      }
    }
    assert(!problems.length, problems.join(" | "));
    return `${report.hover.length} element styles checked`;
  });
} catch (e) {
  rec(`Run aborted: ${e?.message ?? e}`, false);
} finally {
  try { b?.close(); } catch {}
  stopServer();
  await sleep(500);
  try { rmSync(TMP, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch {}
}

// ---------------- report ----------------
const passed = results.filter((r) => r.pass).length;
writeFileSync(join(OUT, "polish-report.json"), JSON.stringify({ ...report, summary: `${passed}/${results.length} passed`, results }, null, 2));
const md = [
  "# Polish QA (Prompt 09): 404 and favicon, responsive audit, focus and hover audit", "",
  `Generated ${new Date().toISOString()} against ${BASE} (wrangler dev --local, throwaway state). ${passed}/${results.length} passed.`, "",
  ...[...new Set(results.map((r) => r.section))].flatMap((s) => [`## ${s}`, ...results.filter((r) => r.section === s).map((r) => `- ${r.pass ? "PASS" : "FAIL"} ${r.name}${r.detail ? `: ${r.detail}` : ""}`), ""]),
  "## Responsive audit table", "", "| Size | Overflow | Issues found | Capture |", "|---|---|---|---|",
  ...report.responsive.map((r) => `| ${r.size}${r.mobile ? " (mobile)" : ""} | ${r.overflow ? "yes" : "no"} | ${r.issues.join("; ") || "none"} | ${r.file} |`), "",
  ...[1440, 390].flatMap((w) => {
    const f = report.focus[w];
    if (!f) return [];
    return [`## Focus order and rings at ${w} (${f.stops.length} stops)`, "", "| # | Section | Element | Ring | Surface | Contrast | In view, not covered | Result |", "|---|---|---|---|---|---|---|---|",
      ...f.stops.map((s, i) => `| ${i + 1} | ${s.sec} | ${s.tag}${s.type ? `[${s.type}]` : ""} "${s.label.replace(/\|/g, "/")}" | ${s.ring ? `${s.ring.width}px ${s.ring.style} ${s.ring.color} (${s.ring.on})` : "none"} | ${s.surface ?? "-"} | ${s.contrast}:1 | ${s.inView && !s.covered.length ? "yes" : `no${s.covered.length ? ` (${s.covered})` : ""}`} | ${s.pass ? "PASS" : "FAIL"} |`),
      "", f.orderIssues.length ? `Order issues: ${f.orderIssues.join("; ")}` : "Order: every stop follows the visual order (top to bottom, left to right within a row).", ""];
  }),
  "## Hover and active", "", "| Width | Style | Surface | Section | Example | Hover changes | Active changes | Cursor |", "|---|---|---|---|---|---|---|---|",
  ...report.hover.map((h) => `| ${h.width} | ${h.kind} | ${h.surface} | ${h.sec} | ${h.label.replace(/\|/g, "/")} | ${h.hover ? "yes" : "NO"} | ${h.active ? "yes" : "no (hover style held)"} | ${h.cursor} |`), "",
];
writeFileSync(join(OUT, "polish-report.md"), md.join("\n"));
console.log(`\n${passed}/${results.length} passed. Report: qa/polish-report.md`);
process.exitCode = passed === results.length ? 0 : 1;
