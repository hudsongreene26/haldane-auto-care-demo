// Runs every P2 QA script in turn and prints one PASS/FAIL line each. Exit code 1 if any script fails.
// Needs the site running (`npm run worker:dev`). Each script writes its own report to the brief folder's qa/.
// Add new scripts to SCRIPTS as later prompts create them.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPTS = [
  ["hero", "scripts/qa-hero.mjs", "hero-report.md"],
  ["sections", "scripts/qa-sections.mjs", "sections-report.md"],
  ["sections-b", "scripts/qa-sections-b.mjs", "sections-b-report.md"],
  ["hours", "scripts/test-hours.mjs", "hours-tests.txt"],
  ["motion", "scripts/qa-motion.mjs", "motion-report.md"],
  // Starts and stops its own local Worker on port 8790 (throwaway state); does not use the server on 8787.
  ["api", "scripts/qa-api.mjs", "api-report.md"],
  // Starts and stops its own local Worker on port 8792 (throwaway state, simulated email).
  ["form", "scripts/qa-form.mjs", "form-report.md"],
  ["faq-test", "scripts/test-faq-search.mjs", "faq-search-tests.txt"],
  // Serves dist/ itself on port 8794 (static files only).
  ["faq", "scripts/qa-faq.mjs", "faq-report.md"],
  // Prompt 09. Starts and stops its own local Worker on port 8796 (needed for the real 404 status).
  ["polish", "scripts/qa-polish.mjs", "polish-report.md"],
  // Prompt 10. Starts and stops its own local Worker on port 8798; headers, metadata, structure, JSON-LD, CSP flows.
  ["seo", "scripts/qa-seo.mjs", "seo-report.md"],
];
const cwd = fileURLToPath(new URL("..", import.meta.url));

let failed = 0;
for (const [name, script, reportFile] of SCRIPTS) {
  const t = Date.now();
  const r = spawnSync(process.execPath, [script], { cwd, encoding: "utf8", env: process.env });
  const ok = r.status === 0;
  if (!ok) failed++;
  const why = ok ? "" : ` (exit ${r.status}${r.error ? ", " + r.error.message : ""}; ` +
    ((r.stdout + r.stderr).split("\n").filter((l) => /^(FAIL|- FAIL)|Error/.test(l)).slice(0, 3).join(" | ") || "see report") + ")";
  console.log(`${ok ? "PASS" : "FAIL"} ${name.padEnd(9)} ${((Date.now() - t) / 1000).toFixed(1)}s  qa/${reportFile}${why}`);
}
console.log(failed ? `${failed} QA script(s) failed.` : "All QA scripts passed.");
process.exitCode = failed ? 1 : 0;
