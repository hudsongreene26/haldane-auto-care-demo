// Renders public/favicon.svg (our own linework) to public/apple-touch-icon.png at 180 x 180 with headless Chrome
// (scripts/lib/cdp.mjs, no new dependencies). Run again only when the favicon changes:  node scripts/make-touch-icon.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { launch } from "./lib/cdp.mjs";

const SITE = resolve(import.meta.dirname, "..");
const svg = readFileSync(resolve(SITE, "public/favicon.svg"), "utf8");
const b = await launch({ port: 9371 });
try {
  await b.viewport({ w: 180, h: 180, mobile: false });
  // Full-bleed orange ground: iOS rounds the corners itself, so the touch icon has no transparent edge.
  const html = `<!doctype html><style>html,body{margin:0;background:#E07A1F}img{display:block;width:180px;height:180px}</style>` +
    `<img src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}">`;
  await b.load(`data:text/html;base64,${Buffer.from(html).toString("base64")}`);
  const png = await b.screenshot({ clip: { x: 0, y: 0, width: 180, height: 180 } });
  writeFileSync(resolve(SITE, "public/apple-touch-icon.png"), Buffer.from(png, "base64"));
  console.log("public/apple-touch-icon.png written (180 x 180)");
} finally { b.close(); }
