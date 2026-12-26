// A D1 binding over real SQLite (node:sqlite), with the migrations applied.
//
// D1 takes numbered parameters (?1, ?2) and lets one appear twice; node:sqlite
// binds positionally. The order is rebuilt from where each ?N appears. A batch
// returns rows for a statement that has columns, as D1 does.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { forgetKept } from "../../src/db.js";

const MIGRATIONS = new URL("../../migrations/", import.meta.url);

/**
 * Every migration, on a board like the one that has run since the start: workspace "northwind" and its owner were there
 * before 0007. With { fresh: true }, a new install, where the migrations leave no workspace at all.
 */
export function database({ fresh = false } = {}) {
  const d = new DatabaseSync(":memory:");
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) {
    d.exec(readFileSync(new URL(f, MIGRATIONS), "utf8"));
    if (!fresh && f.startsWith("0006")) d.exec("INSERT INTO tenants (id, name) VALUES ('northwind', 'Acme Group'); INSERT INTO members (tenant_id, email, role) VALUES ('northwind', 'sam@northwindit.com', 'owner');");
  }
  return d;
}

// D1 refuses a LIKE or GLOB pattern longer than 50 bytes, where SQLite allows 50,000. Do the same here, so a search
// that would fail on D1 fails in the tests too.
const D1_LIKE_MAX = 50;
const tooComplex = () => new Error("D1_ERROR: LIKE or GLOB pattern too complex: SQLITE_ERROR");
const bytes = (v) => Buffer.byteLength(String(v), "utf8");

export function d1(d, { onPrepare = null } = {}) {
  const prepare = (sql) => {
    if (onPrepare) onPrepare(sql);
    for (const m of sql.matchAll(/(?:LIKE|GLOB)\s+'((?:[^']|'')*)'/gi)) if (bytes(m[1].replace(/''/g, "'")) > D1_LIKE_MAX) throw tooComplex();
    const patternAt = new Set([...sql.matchAll(/(?:LIKE|GLOB)\s+\?(\d+)/gi)].map((m) => Number(m[1])));
    const order = [...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1]));
    const st = d.prepare(sql.replace(/\?\d+/g, "?"));
    let args = [];
    const api = {
      bind: (...a) => {
        const g = a.map((v) => (v === undefined ? null : v));
        for (const n of patternAt) if (typeof g[n - 1] === "string" && bytes(g[n - 1]) > D1_LIKE_MAX) throw tooComplex();
        args = order.length ? order.map((n) => g[n - 1] ?? null) : g; return api; },
      run: async () => { const r = st.run(...args); return { meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } }; },
      first: async () => { const r = st.get(...args); return r ? { ...r } : null; },
      all: async () => ({ results: st.all(...args).map((r) => ({ ...r })) }),
      _run: () => (st.columns().length ? { results: st.all(...args).map((r) => ({ ...r })) } : st.run(...args)),
    };
    return api;
  };
  return { prepare, batch: async (sts) => sts.map((s) => s._run()) };
}

/** A database with two tenants, and an env for the Worker. */
export function world() {
  forgetKept(); // a fresh database has nothing kept from the last one
  const d = database();
  d.prepare("INSERT OR IGNORE INTO tenants (id, name) VALUES ('northwind', 'Acme Group'), ('acme', 'Acme')").run();
  return { d, env: { DB: d1(d), DEV_AUTH: "1" } };
}

/** Register agents straight into a workspace, for tests whose assistants own cards (an owner must be a registered agent). */
export function seedAgents(d, names, tenant = "northwind") {
  const st = d.prepare("INSERT OR IGNORE INTO agents (tenant_id, id, name, provider, roles_json) VALUES (?, ?, ?, 'claude', '[]')");
  for (const n of names) st.run(tenant, "seed-" + n, n);
}
