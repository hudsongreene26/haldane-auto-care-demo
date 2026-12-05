// Gate 2 evidence captures (Prompt 10): first viewport and full page of Home at 390 and 1440, final state (reduced
// motion emulated so the draw-in is complete; the motion itself is covered by qa:motion). Needs the site running
// (`npm run worker:dev`, default http://127.0.0.1:8787). Writes gate2-*.png to the brief folder's qa/.
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch, sleep } from "./lib/cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const OUT = process.env.QA_DIR ?? "../brief/qa";
mkdirSync(OUT, { recursive: true });
const b = await launch({ port: 9385 });
try {
  await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  for (const vp of [{ w: 390, h: 844, mobile: true }, { w: 1440, h: 900, mobile: false }]) {
    await b.viewport(vp);
    await b.load(BASE + "/", { allImages: true });
    await b.evaluate(`(async () => { await new Promise((r) => setTimeout(r, 1200)); return true; })()`); // availability loaded
    writeFileSync(join(OUT, `gate2-home-${vp.w}-viewport.png`), Buffer.from(await b.screenshot(), "base64"));
    // Full page: hide the fixed call bar so it is not painted over the middle of the capture (it shows in the viewport shot).
    await b.evaluate(`(() => { const s = document.createElement("style"); s.textContent = ".callbar{display:none!important}"; document.head.append(s); return true; })()`);
    await sleep(200);
    writeFileSync(join(OUT, `gate2-home-${vp.w}-full.png`), Buffer.from(await b.screenshot({ fullPage: true }), "base64"));
    console.log(`captured ${vp.w}`);
  }
} finally { b.close(); }
