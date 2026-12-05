// Build step (Prompt 10, runs after `astro build`): writes the Content-Security-Policy into dist/_headers.
// Hashes (sha256) every inline executable <script>, every <style> element and every style="" attribute found in
// dist/**/*.html, so there is no 'unsafe-inline' for scripts or for the site's styles. Data blocks (application/json,
// application/ld+json) are not executed and need no hash.
//   CSP_MODE=report-only  -> Content-Security-Policy-Report-Only (local testing); default -> enforced.
// Turnstile needs script-src and frame-src https://challenges.cloudflare.com (docs checked 2026-11-30:
// https://developers.cloudflare.com/turnstile/reference/content-security-policy/); connect-src 'self' covers the API.
// _headers limits (https://developers.cloudflare.com/workers/static-assets/headers/): 2,000 characters per line.
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const TURNSTILE = "https://challenges.cloudflare.com";

const htmlFiles = [];
(function walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p); else if (p.endsWith(".html")) htmlFiles.push(p);
  }
})(DIST);

const hash = (s) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`;
const scripts = new Set(), styles = new Set(), attrs = new Set();
const EXEC = /^(|module|text\/javascript|application\/javascript)$/i;
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

// The developer token page /scaffold-check/ (Prompt 01, chrome off, no forms) uses dozens of style="" swatches; it gets
// its own rule (same policy with 'unsafe-inline' for styles only) so the site-wide policy stays hash-only.
const isDevPage = (file) => file.endsWith(`${sep}scaffold-check${sep}index.html`);

for (const file of htmlFiles) {
  const html = readFileSync(file, "utf8");
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const a = m[1];
    if (/\bsrc\s*=/.test(a)) continue;
    const type = a.match(/\btype\s*=\s*["']?([^"'\s>]+)/i)?.[1] ?? "";
    if (!EXEC.test(type)) continue;
    scripts.add(hash(m[2]));
  }
  if (/\son[a-z]+\s*=\s*["']/i.test(html.replace(/<script\b[\s\S]*?<\/script>/gi, ""))) {
    console.error(`csp: inline event handler in ${file}; move it to a script file.`);
    process.exit(1);
  }
  if (isDevPage(file)) continue;
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) styles.add(hash(m[1]));
  for (const m of html.matchAll(/\sstyle\s*=\s*"([^"]*)"/gi)) attrs.add(hash(decode(m[1])));
}

const build = ({ devPage = false } = {}) => [
  "default-src 'self'",
  `script-src 'self' ${TURNSTILE} ${[...scripts].join(" ")}`,
  devPage ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' ${[...styles].join(" ")}`.trim(),
  // style="" attributes (Process rail index, About floor-plan label positions) are hashed; CSP accepts hashes for
  // attributes only together with 'unsafe-hashes'. A style attribute cannot run code.
  devPage ? "style-src-attr 'unsafe-inline'" : `style-src-attr 'unsafe-hashes' ${[...attrs].join(" ")}`.trim(),
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  `frame-src ${TURNSTILE}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const name = process.env.CSP_MODE === "report-only" ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy";
const line = `  ${name}: ${build()}`;
const devLine = `  ${name}: ${build({ devPage: true })}`;
for (const l of [line, devLine]) {
  if (l.length > 2000) { console.error(`csp: header line is ${l.length} characters (limit 2,000)`); process.exit(1); }
}

const headersFile = join(DIST, "_headers");
// Normalise to LF first (a Windows checkout may give public/_headers CRLF line endings), so the file never mixes both.
let text = readFileSync(headersFile, "utf8").replace(/\r\n/g, "\n").replace(/^ {2}Content-Security-Policy(-Report-Only)?:.*\n/gm, "");
text = text.replace(/^\/\*\n/m, `/*\n${line}\n`);
if (!text.includes(line)) { console.error("csp: could not find the /* rule in dist/_headers"); process.exit(1); }
// Dev page: detach the site-wide policy (matching rules combine, so without the detach both would apply), set its own.
text += `\n# Developer token page (Prompt 01): same policy, inline styles allowed for its swatches. Written by scripts/csp.mjs.\n` +
  `/scaffold-check/*\n  ! ${name}\n${devLine}\n`;
writeFileSync(headersFile, text);
console.log(`csp: ${name} written to dist/_headers (${htmlFiles.length} pages; ${scripts.size} script, ${styles.size} style, ` +
  `${attrs.size} style-attribute hashes; ${line.length} chars)`);
