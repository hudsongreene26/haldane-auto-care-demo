// Shared by the QA scripts: a minimal PNG decoder and rendered-pixel contrast measurement. No dependencies.
import { inflateSync } from "node:zlib";
import { contrast } from "../../src/lib/contrast.js";

// ---- minimal PNG decoder (8-bit RGB / RGBA, non-interlaced: what Chrome produces) ----
export function decodePng(buf) {
  let p = 8, w = 0, h = 0, type = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), t = buf.toString("ascii", p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (t === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); type = d[9]; if (d[8] !== 8 || d[12]) throw new Error("PNG format"); }
    if (t === "IDAT") idat.push(d);
    p += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3, stride = w * bpp, raw = inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0, b = y ? px[(y - 1) * stride + x] : 0, c = x >= bpp && y ? px[(y - 1) * stride + x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * stride + x] = v & 255;
    }
  }
  const hex = (i) => "#" + [px[i], px[i + 1], px[i + 2]].map((n) => n.toString(16).padStart(2, "0")).join("").toUpperCase();
  return { w, h, bpp, at: (x, y) => hex((y * w + x) * bpp) };
}

/** Rendered-pixel contrast: background = most common colour in the text box, text = the pixel furthest from it.
 *  Grid check: count grid-line pixels (#1F3A63, the only other ground behind hero text) within 2 CSS px of a glyph
 *  core pixel. 0 means every glyph is read against the background; otherwise worstRatio is text vs grid line. */
const GRID = "#1F3A63";
export function measure(png, scale) {
  const counts = new Map();
  for (let y = 0; y < png.h; y++) for (let x = 0; x < png.w; x++) { const c = png.at(x, y); counts.set(c, (counts.get(c) ?? 0) + 1); }
  const bg = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  let text = bg, best = 0;
  for (const [c] of counts) { const r = contrast(c, bg); if (r > best) { best = r; text = c; } }
  const gridInBox = counts.get(GRID) ?? 0;
  let gridTouching = 0;
  if (gridInBox) {
    const R = 2 * scale, seen = new Set();
    for (let y = 0; y < png.h; y++) for (let x = 0; x < png.w; x++) {
      if (contrast(png.at(x, y), bg) < best * 0.9) continue;            // glyph core pixels only
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= png.w || ny >= png.h) continue;
        const k = ny * png.w + nx;
        if (!seen.has(k) && png.at(nx, ny) === GRID) { seen.add(k); gridTouching++; }
      }
    }
  }
  return {
    background: bg, text, ratio: +best.toFixed(2), gridPixelsInBox: gridInBox, gridPixelsTouchingGlyphs: gridTouching,
    worstRatio: +(gridTouching ? contrast(text, GRID) : best).toFixed(2),
  };
}
