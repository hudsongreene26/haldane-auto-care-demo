// Prompt 10 QA: metadata, structure audit, structured data, response headers and the Content Security Policy.
// Starts its own `wrangler dev --local` on port 8798 (throwaway state outside the repo, migration applied, the Turnstile
// TEST secret and a random salt), because response headers and the 404 status only come from Workers static assets.
// Runs every flow in headless Chrome and records CSP violations (securitypolicyviolation events, injected before any
// page script) plus console errors and uncaught exceptions. Writes to the brief folder's qa/: seo-report.md,
// seo-report.json. Exit code 1 on any FAIL.
//   Usage (after `npm run build`):  npm run qa:seo
//   QA_EXPECT_CSP=report-only  accept the report-only header (the first, local pass; see scripts/csp.mjs)
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { launch, sleep } from "./lib/cdp.mjs";
import { TEST_SECRET } from "./lib/turnstile-test.mjs";
import { hours, shopPhone } from "../site.config.js";

const SITE = resolve(import.meta.dirname, "..");
const PORT = Number(process.env.QA_SEO_PORT ?? 8798);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.QA_DIR ?? "../brief/qa";
mkdirSync(OUT, { recursive: true });
const isWin = process.platform === "win32";
const EXPECT_CSP = process.env.QA_EXPECT_CSP === "report-only" ? "content-security-policy-report-only" : "content-security-policy";

const results = [];
let section = "";
const report = { generated: new Date().toISOString(), cspHeader: EXPECT_CSP, headers: {}, meta: [], structure: [], jsonLd: null, flows: [], violations: [], consoleErrors: [] };
function rec(name, pass, detail = "") {
  results.push({ section, name, pass: Boolean(pass), detail: String(detail ?? "") });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  (${String(detail).slice(0, 220)})` : ""}`);
}
async function check(name, fn) {
  try { const d = await fn(); rec(name, true, typeof d === "string" ? d : ""); }
  catch (e) { rec(name, false, e?.message ?? e); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

// ---------------- local Worker ----------------
const TMP = mkdtempSync(join(tmpdir(), "qa-seo-"));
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

// ---------------- browser helpers ----------------
let b;
const ev = (x) => b.evaluate(x);
const until = async (expr, ms = 8000) => { const end = Date.now() + ms; let v; do { v = await ev(expr); if (v) return v; await sleep(50); } while (Date.now() < end); return v; };
async function click(sel) {
  await ev(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: "center" })`);
  await sleep(30);
  const r = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const r = (e.closest("label") && e.matches("input") ? e.closest("label") : e).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await b.send("Input.dispatchMouseEvent", { type: "mousePressed", x: r.x, y: r.y, button: "left", clickCount: 1 });
  await b.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: r.x, y: r.y, button: "left", clickCount: 1 });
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

// Violations and console errors, tagged with the flow that was running.
let flow = "";
const seen = { violations: [], errors: [] };
function watch() {
  b.on((msg) => {
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      const text = msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
      seen.errors.push({ flow, text });
    } else if (msg.method === "Runtime.exceptionThrown") {
      seen.errors.push({ flow, text: msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text });
    } else if (msg.method === "Log.entryAdded" && ["error", "warning"].includes(msg.params.entry.level)) {
      const t = msg.params.entry.text;
      if (/Content Security Policy|Content-Security-Policy/i.test(t)) seen.violations.push({ flow, text: t, source: "console" });
      // The 404 page's own document status is expected, not an error.
      else if (msg.params.entry.level === "error" && !(/status of 404/.test(t) && /\/no-such-page$/.test(msg.params.entry.url ?? "")))
        seen.errors.push({ flow, text: `${t} ${msg.params.entry.url ?? ""}`.trim() });
    }
  });
}
const pullPageViolations = async () => {
  const v = await ev(`(window.__cspv || []).splice(0)`).catch(() => []);
  for (const x of v) seen.violations.push({ flow, text: `${x.directive} blocked ${x.blocked} (${x.source}:${x.line}) ${x.sample}`.trim(), source: "event" });
};
async function runFlow(name, fn) {
  flow = name;
  const before = { v: seen.violations.length, e: seen.errors.length };
  await check(`Flow: ${name}`, async () => {
    const d = await fn();
    await sleep(300);
    await pullPageViolations();
    const v = seen.violations.slice(before.v), e = seen.errors.slice(before.e);
    report.flows.push({ name, detail: d ?? "", violations: v.length, consoleErrors: e.length });
    assert(!v.length, `${v.length} CSP violation(s): ${v.map((x) => x.text).join(" | ")}`);
    assert(!e.length, `${e.length} console error(s): ${e.map((x) => x.text).join(" | ")}`);
    return `${d ? d + "; " : ""}0 CSP violations, 0 console errors`;
  });
}
const PAGES = [["Home", "/"], ["Privacy", "/privacy/"], ["404", "/no-such-page"]];

try {
  await startServer();

  // ================= 1. Response headers =================
  section = "Response headers";
  console.log(`\n# ${section}`);
  const astroAsset = (await (await fetch(`${BASE}/`)).text()).match(/\/_astro\/[^"]+\.css/)[0];
  const H = [["/", 200, "html"], ["/privacy/", 200, "html"], [astroAsset, 200, "hashed"], ["/no-such-page", 404, "html"], ["/api/availability", 200, "api"]];
  for (const [path, status, kind] of H) {
    await check(`${path} (${kind})`, async () => {
      const r = await fetch(BASE + path, { headers: { Accept: kind === "api" ? "application/json" : "text/html" } });
      const h = Object.fromEntries([...r.headers].filter(([k]) => !["date", "etag", "transfer-encoding", "content-length", "cf-cache-status", "connection", "keep-alive", "vary"].includes(k)));
      report.headers[path] = { status: r.status, headers: h };
      assert(r.status === status, `status ${r.status}`);
      assert(h["x-robots-tag"] === "noindex, nofollow", `X-Robots-Tag ${h["x-robots-tag"]}`);
      assert(h["x-content-type-options"] === "nosniff", "nosniff");
      assert(h["referrer-policy"] === "strict-origin-when-cross-origin", "Referrer-Policy");
      assert(h["permissions-policy"] === "camera=(), microphone=(), geolocation=(), payment=()", `Permissions-Policy ${h["permissions-policy"]}`);
      assert(h["x-frame-options"] === "DENY", "X-Frame-Options");
      const want = { html: "public, max-age=0, must-revalidate", hashed: "public, max-age=31536000, immutable", api: "no-store" }[kind];
      assert(h["cache-control"] === want, `Cache-Control "${h["cache-control"]}" (want "${want}")`);
      if (kind === "api") assert(/default-src 'none'/.test(h["content-security-policy"] ?? ""), "API CSP");
      else {
        const csp = h[EXPECT_CSP];
        assert(csp, `no ${EXPECT_CSP} header`);
        for (const d of ["default-src 'self'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "frame-src https://challenges.cloudflare.com", "img-src 'self' data:", "font-src 'self'", "connect-src 'self'"]) assert(csp.includes(d), `CSP lacks ${d}`);
        const scriptSrc = csp.split(";").find((x) => x.trim().startsWith("script-src"));
        assert(!/unsafe-inline|unsafe-eval/.test(scriptSrc), "script-src has unsafe-*");
        const styleSrc = csp.split(";").find((x) => x.trim().startsWith("style-src "));
        assert(!/unsafe-inline/.test(styleSrc), "style-src has 'unsafe-inline'");
      }
      return `${r.status}, Cache-Control ${h["cache-control"]}`;
    });
  }
  await check("No header set twice with joined values (Cache-Control, X-Robots-Tag)", async () => {
    for (const [p, v] of Object.entries(report.headers)) {
      const cc = v.headers["cache-control"] ?? "";
      assert((cc.match(/max-age|no-store/g) ?? []).length === 1 && !(/immutable/.test(cc) && /must-revalidate/.test(cc)), `${p} Cache-Control ${cc}`);
      assert(v.headers["x-robots-tag"] === "noindex, nofollow", `${p} X-Robots-Tag ${v.headers["x-robots-tag"]}`);
    }
  });
  await check("robots.txt allows all (no Disallow, so crawlers can see noindex)", async () => {
    const r = await fetch(`${BASE}/robots.txt`);
    const t = await r.text();
    assert(r.status === 200 && /^User-agent: \*/m.test(t) && !/^Disallow:\s*\S/m.test(t), t);
    return t.replace(/\n/g, " / ");
  });
  await check("No sitemap", async () => { const r = await fetch(`${BASE}/sitemap.xml`); assert(r.status === 404, `status ${r.status}`); return "/sitemap.xml 404"; });

  b = await launch({ port: 9383, bypassCSP: false }); // the CSP under test stays on
  await b.send("Log.enable");
  await b.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__cspv = []; document.addEventListener("securitypolicyviolation", (e) => window.__cspv.push({ directive: e.violatedDirective, blocked: e.blockedURI, source: e.sourceFile, line: e.lineNumber, sample: e.sample, disposition: e.disposition }), true);` });
  watch();

  // ================= 2. Metadata =================
  section = "Metadata";
  console.log(`\n# ${section}`);
  await b.viewport({ w: 1440, h: 900, mobile: false });
  await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  const titles = new Set(), descs = new Set();
  for (const [name, path] of PAGES) {
    flow = `metadata ${name}`;
    await b.load(BASE + path);
    const m = await ev(`(() => { const q = (s, a = "content") => document.querySelector(s)?.getAttribute(a) ?? null; return {
      title: document.title, lang: document.documentElement.lang, description: q('meta[name="description"]'), robots: q('meta[name="robots"]'),
      viewport: q('meta[name="viewport"]'), themeColor: q('meta[name="theme-color"]'), icon: q('link[rel="icon"]', "href"), touch: q('link[rel="apple-touch-icon"]', "href"),
      ogType: q('meta[property="og:type"]'), ogTitle: q('meta[property="og:title"]'), ogDesc: q('meta[property="og:description"]'), ogSite: q('meta[property="og:site_name"]'),
      ogImage: q('meta[property="og:image"]'), twCard: q('meta[name="twitter:card"]'), twTitle: q('meta[name="twitter:title"]'), twDesc: q('meta[name="twitter:description"]'),
      canonical: q('link[rel="canonical"]', "href"), jsonLd: document.querySelectorAll('script[type="application/ld+json"]').length }; })()`);
    report.meta.push({ page: name, path, ...m });
    await check(`${name}: title, description, lang, viewport, theme-color, favicon, robots, OG/Twitter text, no canonical, no og:image`, async () => {
      assert(m.title && m.description, "missing title/description");
      assert(m.lang === "en", "lang");
      assert(m.viewport === "width=device-width, initial-scale=1", "viewport");
      assert(m.themeColor === "#12294A", "theme-color");
      assert(m.icon === "/favicon.svg" && m.touch === "/apple-touch-icon.png", "favicon links");
      assert(m.robots === "noindex, nofollow", "robots meta");
      assert(m.ogType === "website" && m.ogTitle === m.title && m.ogDesc === m.description && m.ogSite, "OG tags");
      assert(m.twCard === "summary" && m.twTitle === m.title && m.twDesc === m.description, "Twitter tags");
      assert(!m.canonical && !m.ogImage, "canonical or og:image present");
      assert(m.jsonLd === (name === "Home" ? 1 : 0), `JSON-LD blocks ${m.jsonLd}`);
      assert(/fictional|demo/i.test(m.title + m.description), "no demo wording");
      titles.add(m.title); descs.add(m.description);
      return `"${m.title}"`;
    });
  }
  await check("Titles and descriptions are unique per page", async () => { assert(titles.size === PAGES.length && descs.size === PAGES.length, `${titles.size} titles, ${descs.size} descriptions`); });
  await check("Home description: business name, auto repair, fictional demo; no town", async () => {
    const d = report.meta[0].description;
    assert(/Haldane Auto Care/.test(d) && /auto repair/i.test(d) && /fictional/i.test(d), d);
    assert(!/\b(Mankato|Rochester|Owatonna|Albert Lea|Faribault|Austin|Winona|New Ulm|Fairmont|Worthington)\b/.test(d), "town named");
    return d;
  });

  // ================= 3. Structure audit =================
  section = "Structure audit";
  console.log(`\n# ${section}`);
  const VAGUE = /^(click here|here|read more|more|learn more|link|this|go)$/i;
  for (const [name, path] of PAGES) {
    flow = `structure ${name}`;
    await b.load(BASE + path, { allImages: true });
    const s = await ev(`(() => {
      const vis = (e) => !!e.getClientRects().length && getComputedStyle(e).visibility !== "hidden";
      const hs = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].filter((h) => !h.closest("template")).map((h) => ({ level: +h.tagName[1], text: h.textContent.trim().replace(/\\s+/g, " ").slice(0, 60), shown: vis(h) }));
      const skips = []; let prev = 0; for (const h of hs) { if (prev && h.level > prev + 1) skips.push(\`h\${prev} -> h\${h.level} "\${h.text}"\`); prev = h.level; }
      const count = (sel) => [...document.querySelectorAll(sel)].filter((e) => !e.closest("template")).length;
      const topLevel = (sel) => [...document.querySelectorAll(sel)].filter((e) => !e.parentElement.closest("article,aside,main,nav,section")).length;
      const imgs = [...document.querySelectorAll("img")].map((i) => ({ src: (i.currentSrc || i.src).split("/").pop().slice(0, 40), alt: i.getAttribute("alt"), hidden: !!i.closest('[aria-hidden="true"]') }));
      const svgs = [...document.querySelectorAll("svg")].filter((s) => !s.closest("svg svg") && !s.parentElement.closest("svg"));
      const svgInfo = { total: svgs.length, hidden: svgs.filter((s) => s.getAttribute("aria-hidden") === "true" || s.closest('[aria-hidden="true"]')).length,
        named: svgs.filter((s) => s.getAttribute("role") === "img" && (s.getAttribute("aria-label") || s.getAttribute("aria-labelledby") || s.querySelector("title"))).length,
        unlabelled: svgs.filter((s) => !(s.getAttribute("aria-hidden") === "true" || s.closest('[aria-hidden="true"]')) && !(s.getAttribute("role") === "img" && (s.getAttribute("aria-label") || s.getAttribute("aria-labelledby") || s.querySelector("title")))).map((s) => s.outerHTML.slice(0, 80)) };
      const ids = new Set([...document.querySelectorAll("[id]")].map((e) => e.id));
      const brokenRefs = [];
      for (const a of ["aria-labelledby", "aria-describedby", "aria-controls"]) for (const e of document.querySelectorAll(\`[\${a}]\`)) for (const id of e.getAttribute(a).split(/\\s+/).filter(Boolean)) if (!ids.has(id)) brokenRefs.push(\`\${e.tagName.toLowerCase()}[\${a}=\${id}]\`);
      const VALID = new Set("aria-activedescendant aria-atomic aria-autocomplete aria-busy aria-checked aria-colcount aria-colindex aria-colspan aria-controls aria-current aria-describedby aria-description aria-details aria-disabled aria-errormessage aria-expanded aria-flowto aria-haspopup aria-hidden aria-invalid aria-keyshortcuts aria-label aria-labelledby aria-level aria-live aria-modal aria-multiline aria-multiselectable aria-orientation aria-owns aria-placeholder aria-posinset aria-pressed aria-readonly aria-relevant aria-required aria-roledescription aria-rowcount aria-rowindex aria-rowspan aria-selected aria-setsize aria-sort aria-valuemax aria-valuemin aria-valuenow aria-valuetext".split(" "));
      const badAria = []; for (const e of document.querySelectorAll("*")) for (const at of e.getAttributeNames()) if (at.startsWith("aria-") && !VALID.has(at)) badAria.push(\`\${e.tagName.toLowerCase()} \${at}\`);
      const IMPLICIT = { nav: "navigation", main: "main", header: "banner", footer: "contentinfo", button: "button", a: "link", form: "form", aside: "complementary", article: "article", img: "img", table: "table", ul: "list", ol: "list", li: "listitem", section: "region", dialog: "dialog" };
      const roles = [...document.querySelectorAll("[role]")].map((e) => ({ tag: e.tagName.toLowerCase(), role: e.getAttribute("role") }));
      const redundant = roles.filter((r) => IMPLICIT[r.tag] === r.role).map((r) => \`<\${r.tag} role="\${r.role}">\`);
      const KNOWN = new Set("alert alertdialog application article banner button cell checkbox columnheader combobox complementary contentinfo definition dialog directory document feed figure form grid gridcell group heading img link list listbox listitem log main marquee math menu menubar menuitem menuitemcheckbox menuitemradio navigation none note option presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status switch tab table tablist tabpanel term textbox timer toolbar tooltip tree treegrid treeitem".split(" "));
      const invalidRoles = roles.filter((r) => !r.role.split(/\\s+/).every((x) => KNOWN.has(x))).map((r) => \`<\${r.tag} role="\${r.role}">\`);
      const links = [...document.querySelectorAll("a[href]")].filter((a) => !a.closest("template")).map((a) => ({ text: (a.getAttribute("aria-label") || a.innerText || a.textContent).trim().replace(/\\s+/g, " "), href: a.getAttribute("href"), shown: vis(a) }));
      const skip = document.querySelector(".skip-link");
      return { hs, skips, h1: count("h1"), landmarks: { header: topLevel("header"), nav: count("nav"), main: count("main"), footer: topLevel("footer"), search: count('search,[role="search"]') },
        navLabels: [...document.querySelectorAll("nav")].map((n) => n.getAttribute("aria-label") || n.getAttribute("aria-labelledby") || ""),
        imgs, svgInfo, brokenRefs, badAria, redundant, invalidRoles, links, skipFirst: document.body.querySelector("a,button,input,select,textarea,[tabindex]") === skip, skipHref: skip?.getAttribute("href") };
    })()`);
    // Accessible names of every control from Chrome's accessibility tree (what a screen reader gets).
    const ax = await b.send("Accessibility.getFullAXTree");
    const CONTROL = new Set(["button", "link", "textbox", "searchbox", "checkbox", "radio", "combobox", "listbox", "switch", "slider", "spinbutton", "menuitem", "tab"]);
    const unnamed = ax.nodes.filter((n) => !n.ignored && CONTROL.has(n.role?.value) && !(n.name?.value ?? "").trim()).map((n) => n.role.value);
    const controls = ax.nodes.filter((n) => !n.ignored && CONTROL.has(n.role?.value)).length;
    // Skip link: Tab once from the top, Enter, focus moves to <main>.
    await ev(`window.scrollTo(0, 0); document.activeElement?.blur(); true`);
    await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    const firstFocus = await ev(`document.activeElement.className`);
    await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await sleep(150);
    const afterSkip = await ev(`document.activeElement.id`);
    const vague = s.links.filter((l) => VAGUE.test(l.text));
    const sameTextDiffHref = Object.entries(s.links.reduce((m, l) => ((m[l.text] ??= new Set()).add(l.href), m), {})).filter(([, h]) => h.size > 1).map(([t, h]) => `"${t}" -> ${[...h].join(", ")}`);
    const row = { page: name, ...s, unnamed, controls, firstFocus, afterSkip, vague, sameTextDiffHref };
    report.structure.push(row);
    await check(`${name}: exactly one H1`, async () => { assert(s.h1 === 1, `${s.h1} H1`); return s.hs.find((h) => h.level === 1).text; });
    await check(`${name}: heading levels never skip`, async () => { assert(!s.skips.length, s.skips.join("; ")); return s.hs.map((h) => "h" + h.level).join(" "); });
    await check(`${name}: landmarks (banner, main, contentinfo once; nav labelled; FAQ search on Home)`, async () => {
      const L = s.landmarks;
      assert(L.header === 1 && L.main === 1 && L.footer === 1, JSON.stringify(L));
      assert(L.nav >= 1 && (L.nav === 1 || s.navLabels.every(Boolean)), `nav ${L.nav}, labels ${s.navLabels}`);
      assert(L.search === (name === "Home" ? 1 : 0), `search ${L.search}`);
      return JSON.stringify(L);
    });
    await check(`${name}: skip link is the first focus stop and moves focus to <main>`, async () => { assert(s.skipFirst && /skip-link/.test(firstFocus) && afterSkip === "main", `first ${firstFocus}, after Enter #${afterSkip}`); });
    await check(`${name}: every image has alt; every SVG is hidden or named`, async () => {
      const noAlt = s.imgs.filter((i) => i.alt === null);
      assert(!noAlt.length, `no alt: ${noAlt.map((i) => i.src)}`);
      assert(!s.svgInfo.unlabelled.length, `unlabelled svg: ${s.svgInfo.unlabelled.join(" | ")}`);
      return `${s.imgs.length} img (${s.imgs.map((i) => `${i.src} alt="${i.alt}"`).join("; ") || "none"}); ${s.svgInfo.total} svg (${s.svgInfo.hidden} aria-hidden, ${s.svgInfo.named} named)`;
    });
    await check(`${name}: every control has an accessible name`, async () => { assert(!unnamed.length, `unnamed: ${unnamed.join(", ")}`); return `${controls} controls`; });
    await check(`${name}: no vague link text ("click here" style)`, async () => { assert(!vague.length, vague.map((l) => l.text).join(", ")); return `${s.links.length} links`; });
    await check(`${name}: aria-* attributes valid, references resolve, no invalid or redundant roles`, async () => {
      assert(!s.badAria.length, `invalid aria: ${s.badAria.join(", ")}`);
      assert(!s.brokenRefs.length, `broken refs: ${s.brokenRefs.join(", ")}`);
      assert(!s.invalidRoles.length, `invalid roles: ${s.invalidRoles.join(", ")}`);
      assert(!s.redundant.filter((r) => !/^<(ul|ol) role="list">$/.test(r)).length, `redundant: ${s.redundant.join(", ")}`);
      return s.redundant.length ? `kept on purpose: ${[...new Set(s.redundant)].join(", ")} (list-style none removes list semantics in Safari)` : "";
    });
  }

  // ================= 4. Structured data =================
  section = "Structured data (JSON-LD)";
  console.log(`\n# ${section}`);
  // Vocabulary checked by hand on schema.org on 2026-11-30 (https://schema.org/AutoRepair,
  // https://schema.org/OpeningHoursSpecification, https://schema.org/DayOfWeek; schema.org V30.1). AutoRepair:
  // Thing > Organization / Place > LocalBusiness > AutomotiveBusiness > AutoRepair. Properties and where they come from:
  const VOCAB = {
    AutoRepair: { name: "Thing (Text)", description: "Thing (Text)", telephone: "Organization, Place (Text)", openingHoursSpecification: "Place (OpeningHoursSpecification)", areaServed: "Organization (AdministrativeArea, GeoShape, Place or Text)" },
    OpeningHoursSpecification: { dayOfWeek: "DayOfWeek", opens: "Time", closes: "Time" },
  };
  const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "PublicHolidays"].map((d) => `https://schema.org/${d}`);
  const html = readFileSync(join(SITE, "dist/index.html"), "utf8");
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  let ld;
  await check("Home has one JSON-LD block and it parses", async () => { assert(blocks.length === 1, `${blocks.length} blocks`); ld = JSON.parse(blocks[0]); report.jsonLd = ld; });
  await check("Type AutoRepair, @context https://schema.org, every property valid schema.org for its type", async () => {
    assert(ld["@context"] === "https://schema.org" && ld["@type"] === "AutoRepair", "type/context");
    const walk = (o, path) => {
      const t = o["@type"]; assert(VOCAB[t], `${path}: unknown type ${t}`);
      for (const k of Object.keys(o)) if (!k.startsWith("@")) assert(VOCAB[t][k], `${path}.${k} not a checked ${t} property`);
      for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) if (x && typeof x === "object") walk(x, `${path}.${k}`);
    };
    walk(ld, "AutoRepair");
    for (const s of ld.openingHoursSpecification) {
      assert(s.dayOfWeek.every((d) => DAYS.includes(d)), `dayOfWeek ${s.dayOfWeek}`);
      assert(/^\d{2}:\d{2}:\d{2}$/.test(s.opens) && /^\d{2}:\d{2}:\d{2}$/.test(s.closes), "Time format");
    }
    return "checked against the schema.org pages for AutoRepair, OpeningHoursSpecification and DayOfWeek (V30.1)";
  });
  await check("Facts come from site.config.js (hours, phone); areaServed text; description says fictional demo", async () => {
    const open = hours.filter((h) => h.open);
    const fromLd = ld.openingHoursSpecification.flatMap((s) => s.dayOfWeek.map((d) => `${d.split("/").pop()} ${s.opens.slice(0, 5)}-${s.closes.slice(0, 5)}`)).sort();
    const fromCfg = open.map((h) => `${h.label} ${h.open}-${h.close}`).sort();
    assert(JSON.stringify(fromLd) === JSON.stringify(fromCfg), `${fromLd} vs ${fromCfg}`);
    assert(ld.telephone.replace(/\D/g, "") === shopPhone.href.replace(/\D/g, ""), "telephone");
    assert(ld.areaServed === "Southern Minnesota (fictional)", "areaServed");
    assert(/fictional/i.test(ld.description) && /demo/i.test(ld.description), "description");
    return `${fromCfg.length} open days, telephone ${ld.telephone}`;
  });
  await check("No address, url, image, aggregateRating, review or priceRange", async () => {
    const bad = ["address", "url", "image", "aggregateRating", "review", "priceRange", "logo", "sameAs", "geo"].filter((k) => k in ld);
    assert(!bad.length, bad.join(", "));
  });
  await check("Source comment says a live client site replaces this with confirmed facts", async () => {
    assert(/live client site replaces this with confirmed facts/i.test(readFileSync(join(SITE, "src/lib/structured-data.js"), "utf8")), "comment missing");
  });

  // ================= 5. CSP flows =================
  section = `Content Security Policy flows (${EXPECT_CSP})`;
  console.log(`\n# ${section}`);
  await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  for (const vp of [{ w: 390, h: 844, mobile: true }, { w: 1440, h: 900, mobile: false }]) {
    await runFlow(`Home load at ${vp.w}, hero motion and count-up play, status line`, async () => {
      await b.viewport(vp);
      await b.load(BASE + "/");
      const motion = await ev(`document.documentElement.classList.contains("motion")`);
      await sleep(3200);
      const st = await ev(`({ status: document.querySelector("[data-status-text]")?.textContent.trim() ?? "" })`);
      assert(motion, "motion class not set");
      assert(/OPEN|CLOSED|HOURS/.test(st.status), `status line "${st.status}"`);
      // Count-up runs once the stats are in view; afterwards the final values (already in the HTML) must be back.
      const finals = await ev(`[...document.querySelectorAll(".stats [data-count]")].map((e) => e.dataset.count)`);
      await ev(`document.querySelector(".stats").scrollIntoView({ block: "center" }); true`);
      const counted = await until(`[...document.querySelectorAll(".stats [data-count]")].every((e) => e.textContent.trim() === e.dataset.count)`, 5000);
      st.stats = await ev(`[...document.querySelectorAll(".stats [data-count]")].map((e) => e.textContent.trim()).join(" ")`);
      assert(counted, `count-up did not finish: ${st.stats} (want ${finals.join(" ")})`);
      await ev(`window.scrollTo(0, document.body.scrollHeight); true`); await sleep(600); // rail fill and lazy image
      return `motion on, status "${st.status}", stats ${st.stats}`;
    });
  }
  await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await runFlow("Picker, details step with the Turnstile widget, full submission, success and preview", async () => {
    await b.viewport({ w: 1440, h: 900, mobile: false });
    await b.load(BASE + "/");
    await until(`!document.querySelector(".wo").classList.contains("is-loading") && document.querySelector('[data-msg="day"]').textContent.length > 0`);
    const p = await ev(`(async () => { const r = await fetch("/api/availability").then((x) => x.json()); const vals = [...document.querySelectorAll('[data-day-cell] input')].map((i) => i.value); const d = r.days.find((d) => vals.includes(d.date) && !d.full); return { day: d.date, time: d.slots.filter((s) => !s.taken).pop().value }; })()`);
    await click(`input[name=service][value="brakes"]`);
    await click(`input[name=day][value="${p.day}"]`);
    await click(`input[name=time][value="${p.time}"]`);
    await click("[data-continue]");
    assert(await until(`document.querySelector(".wo").dataset.state === "details"`), "details step did not open");
    const token = await until(`(() => { try { return !!(window.turnstile && window.turnstile.getResponse()); } catch { return false; } })()`, 20000);
    assert(token, "Turnstile widget gave no token");
    // The widget's iframe sits in a closed shadow root, so look for it in the frame tree.
    const frames = JSON.stringify((await b.send("Page.getFrameTree")).frameTree);
    const iframe = frames.includes("challenges.cloudflare.com") || (await b.send("Target.getTargets")).targetInfos.some((t) => t.url.includes("challenges.cloudflare.com"));
    await type("#appt-name", "Test Person");
    await type("#appt-phone", "5075550123");
    await type("#appt-email", "test@example.com");
    await type("#appt-vehicle", "2015 Sample Sedan");
    await type("#appt-note", "CSP flow test.");
    await click("#appt-consent");
    await click("[data-send]");
    assert(await until(`document.querySelector(".wo").dataset.state === "success"`, 15000), "no success state");
    const ref = await ev(`document.querySelector("[data-ref]").textContent`);
    return `Turnstile widget token received${iframe ? " (iframe from challenges.cloudflare.com in the frame tree)" : ""}, reference ${ref}`;
  });
  await runFlow("FAQ search: results, no match, clear", async () => {
    await b.load(BASE + "/");
    await type("#faq-q", "brake");
    assert(await until(`!document.querySelector("[data-faq-results]").hidden`), "no results");
    const n = await ev(`document.querySelectorAll("[data-faq-results] .faq__item").length`);
    await type("#faq-q", "zzqx unknown words");
    assert(await until(`!document.querySelector("[data-faq-none]").hidden`), "no-match box not shown");
    await click("[data-faq-clear]");
    return `${n} results for "brake", no-match box, cleared`;
  });
  await runFlow("Privacy page", async () => { await b.load(BASE + "/privacy/"); return await ev(`document.querySelector("h1").textContent`); });
  await runFlow("404 page", async () => { await b.load(BASE + "/no-such-page"); return await ev(`document.querySelector("h1").textContent`); });
  await runFlow("Phone menu opens and closes (Header module script)", async () => {
    await b.viewport({ w: 390, h: 844, mobile: true });
    await b.load(BASE + "/");
    if (!(await ev(`!!document.querySelector("[data-menu-toggle]") && !!document.querySelector("[data-menu-toggle]").getClientRects().length`))) return "no menu toggle at 390";
    await click("[data-menu-toggle]"); const open = await ev(`!document.querySelector("[data-menu]").hidden`);
    await click("[data-menu-toggle]");
    assert(open, "menu did not open");
    return "menu opened and closed";
  });
  report.violations = seen.violations;
  report.consoleErrors = seen.errors;
  await check("Whole run: zero CSP violations and zero console errors", async () => {
    assert(!seen.violations.length, seen.violations.map((v) => `[${v.flow}] ${v.text}`).join(" | "));
    assert(!seen.errors.length, seen.errors.map((v) => `[${v.flow}] ${v.text}`).join(" | "));
    return `${report.flows.length} flows`;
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
const esc = (s) => String(s ?? "").replace(/\|/g, "/");
writeFileSync(join(OUT, "seo-report.json"), JSON.stringify({ ...report, summary: `${passed}/${results.length} passed`, results }, null, 2));
const md = [
  "# SEO, structure, structured data, headers and CSP (Prompt 10)", "",
  `Generated ${new Date().toISOString()} against ${BASE} (wrangler dev --local, throwaway state, Turnstile test keys). CSP header expected: \`${EXPECT_CSP}\`. ${passed}/${results.length} passed.`, "",
  ...[...new Set(results.map((r) => r.section))].flatMap((s) => [`## ${s}`, ...results.filter((r) => r.section === s).map((r) => `- ${r.pass ? "PASS" : "FAIL"} ${r.name}${r.detail ? `: ${r.detail}` : ""}`), ""]),
  "## Metadata per page", "", "| Page | Title | Description | Robots | Favicon | OG / Twitter | Canonical | JSON-LD |", "|---|---|---|---|---|---|---|---|",
  ...report.meta.map((m) => `| ${m.page} | ${esc(m.title)} | ${esc(m.description)} | ${m.robots} | ${m.icon}, ${m.touch} | og:type ${m.ogType}, og:site_name "${esc(m.ogSite)}", og:title/description = title/description, twitter:card ${m.twCard}, no image | ${m.canonical ?? "none"} | ${m.jsonLd} |`), "",
  "## Structure audit", "", "| Page | H1 | Heading order | Landmarks | Skip link | Images (alt) | SVG | Controls named | Vague links | Same text, different target | Roles / aria |", "|---|---|---|---|---|---|---|---|---|---|---|",
  ...report.structure.map((s) => `| ${s.page} | ${s.h1} | ${s.hs.map((h) => "h" + h.level).join(" ")}${s.skips.length ? ` (skips: ${esc(s.skips.join("; "))})` : " (no skips)"} | ${Object.entries(s.landmarks).map(([k, v]) => `${k} ${v}`).join(", ")} | first stop, Enter -> #${s.afterSkip} | ${s.imgs.map((i) => `${i.src}: "${esc(i.alt)}"`).join("; ") || "none"} | ${s.svgInfo.total} (${s.svgInfo.hidden} decorative aria-hidden, ${s.svgInfo.named} named) | ${s.controls - s.unnamed.length}/${s.controls} | ${s.vague.length ? esc(s.vague.map((l) => l.text).join(", ")) : "none"} | ${s.sameTextDiffHref.length ? esc(s.sameTextDiffHref.join("; ")) : "none"} | invalid aria ${s.badAria.length}, broken refs ${s.brokenRefs.length}, invalid roles ${s.invalidRoles.length}, redundant ${[...new Set(s.redundant)].join(" ") || "none"} |`), "",
  "## JSON-LD as rendered (Home)", "", "```json", JSON.stringify(report.jsonLd, null, 2), "```", "",
  "## Response headers (local Worker)", "",
  ...Object.entries(report.headers).flatMap(([p, v]) => [`### ${p} (${v.status})`, "", "```", ...Object.entries(v.headers).map(([k, x]) => `${k}: ${x}`), "```", ""]),
  "## Flows and console", "", "| Flow | Result | CSP violations | Console errors |", "|---|---|---|---|",
  ...report.flows.map((f) => `| ${esc(f.name)} | ${esc(f.detail)} | ${f.violations} | ${f.consoleErrors} |`), "",
  `Violations recorded: ${report.violations.length}. Console errors recorded: ${report.consoleErrors.length}.`,
  ...report.violations.map((v) => `- [${v.flow}] ${v.text}`), ...report.consoleErrors.map((v) => `- error [${v.flow}] ${v.text}`), "",
];
writeFileSync(join(OUT, `seo-report${EXPECT_CSP.endsWith("report-only") ? "-report-only" : ""}.md`), md.join("\n"));
console.log(`\n${passed}/${results.length} passed. Report: qa/seo-report${EXPECT_CSP.endsWith("report-only") ? "-report-only" : ""}.md`);
process.exitCode = passed === results.length ? 0 : 1;
