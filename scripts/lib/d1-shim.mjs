// A tiny in-memory stand-in for the D1 binding (prepare/bind/all/first/run), backed by node:sqlite. Used only by
// scripts/qa-api.mjs to run the Worker's storage and schedule code with a fixed clock (no Wrangler, no network).
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export function memoryD1(migrationsDir) {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(migrationsDir).filter((x) => x.endsWith(".sql")).sort()) db.exec(readFileSync(join(migrationsDir, f), "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async run() {
      const r = db.prepare(sql).run(...args);
      return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    },
  });
  // D1 uses ?1 style numbered params; node:sqlite accepts them as positional when bound in order with repeats
  // resolved by index, so convert ?N to the N-th argument.
  return {
    raw: db,
    prepare(sql) {
      return {
        bind: (...a) => {
          const order = [];
          const s = sql.replace(/\?(\d+)/g, (_, n) => { order.push(a[Number(n) - 1] ?? null); return "?"; });
          return stmt(s, order);
        },
        all: () => stmt(sql).all(), first: () => stmt(sql).first(), run: () => stmt(sql).run(),
      };
    },
  };
}
