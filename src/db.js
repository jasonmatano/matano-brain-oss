// THE ONLY FILE THAT TOUCHES THE DATABASE.
//
// Every other module receives a tenant-bound handle from dbFor() and never sees
// env.DB. The handle binds the tenant as ?1 on every statement, and refuses a
// statement that does not constrain tenant_id to ?1, before it reaches D1. So a
// query cannot run without a tenant, and cannot run against the wrong one by
// forgetting a WHERE clause.
//
// tests/tenancy.test.mjs holds this in three ways: no file in src/ but this one
// mentions env.DB; every helper refuses a missing tenant; and a statement with
// no tenant_id = ?1 is refused at runtime.

export class TenantError extends Error {
  constructor(message) { super(message); this.name = "TenantError"; this.status = 500; }
}

const TENANT_ID = /^[a-z0-9][a-z0-9-]{1,62}$/;

/**
 * Does this statement pin itself to the tenant?
 *
 * A SELECT, UPDATE or DELETE must say `tenant_id = ?1`. An INSERT must name
 * tenant_id first and bind ?1 first: `INSERT INTO t (tenant_id, ...) VALUES (?1, ...)`.
 * A JOIN must pin every table it reads, so it needs one `tenant_id = ?1` per
 * table named after FROM or JOIN. And no OR outside brackets in the WHERE, because
 * `tenant_id = ?1 OR id = ?2` names the tenant and then lets every row through.
 */
export function pinsTenant(sql) {
  const s = String(sql || "");
  if (/^\s*INSERT\b/i.test(s)) {
    return /\(\s*tenant_id\b/i.test(s) && /VALUES\s*\(\s*\?1\b/i.test(s);
  }
  let flat = s;
  for (let prev = ""; prev !== flat;) { prev = flat; flat = flat.replace(/\([^()]*\)/g, ""); }
  if (/\bWHERE\b[\s\S]*\bOR\b/i.test(flat)) return false;
  const pins = (s.match(/\btenant_id\s*=\s*\?1\b/gi) || []).length;
  const tables = (s.match(/\b(FROM|JOIN)\s+[a-z_]+/gi) || []).length;
  return pins >= 1 && pins >= tables;
}

// D1 errors that say nothing about the statement: the database was briefly too busy, or the connection dropped (P185).
// A read that hits one is tried once more after a short wait. A write never is, since it may have landed.
const TRANSIENT = /D1 DB is overloaded|Network connection lost/i;
// P187: D1 counts load over a 10 second window, so one retry after 150ms still failed (6 Dec 12:55Z). A read now
// waits 250ms, then 1.5s more, before it gives up.
const READ_RETRY_MS = [250, 1500];
async function read(go) {
  for (let i = 0; ; i++) {
    try { return await go(); } catch (e) {
      if (i >= READ_RETRY_MS.length || !TRANSIENT.test(String((e && e.message) || e))) throw e;
      await new Promise((r) => setTimeout(r, READ_RETRY_MS[i]));
    }
  }
}

// Things worked out from the database and kept a short while (P195), one Map per tenant for the Worker's life. They
// were kept per binding object, but the Worker is handed a new binding object on each request, so nothing outlived its
// request (P204). One Worker serves one database; a test's fresh database calls forgetKept().
const keptBy = new Map();
const keptFor = (tenantId) => {
  let m = keptBy.get(tenantId); if (!m) keptBy.set(tenantId, (m = new Map()));
  return m;
};
/** Drop everything kept, for every tenant. For a fresh database in tests. */
export const forgetKept = () => keptBy.clear();
// What one request read (P199): D1 says on each answer how many rows it read (meta.rows_read), and D1's overload limit
// is spent by rows read. A request's env carries one meter, and every handle made from that env adds to it, so a
// request that read too much can be named afterwards (src/errors.js keepHeavy).
const METER = Symbol("meter");
/** The request's env with a fresh meter. The binding is the same one, so the short-lived cache stays shared. */
export const metered = (env) => (env ? { ...env, [METER]: { rows: 0, statements: 0, top: [], label: "" } } : env);
/** The meter metered() put on this env, or null. */
export const meterOf = (env) => (env && env[METER]) || null;
const count = (meter, sql, meta) => {
  if (!meter) return;
  const n = Number((meta && meta.rows_read) || 0);
  meter.rows += n; meter.statements += 1;
  if (n > 0) { meter.top.push({ rows: n, sql: String(sql).replace(/\s+/g, " ").slice(0, 80) }); meter.top.sort((a, b) => b.rows - a.rows); meter.top.length = Math.min(meter.top.length, 3); }
};

/** A handle on one tenant's rows. `d1` is a D1 binding; `meter`, when given, counts the rows its statements read. */
export function tenantDb(d1, tenantId, meter = null) {
  if (typeof tenantId !== "string" || !TENANT_ID.test(tenantId)) {
    throw new TenantError("no tenant: every query is made for one tenant");
  }
  if (!d1 || typeof d1.prepare !== "function") throw new TenantError("no database binding");
  const statement = (sql, binds) => {
    if (!pinsTenant(sql)) throw new TenantError(`a statement that does not pin tenant_id = ?1 was refused: ${String(sql).slice(0, 80)}`);
    return d1.prepare(sql).bind(tenantId, ...binds);
  };
  return Object.freeze({
    tenantId,
    /** A Map for values worked out from this tenant's rows and kept a short while (idle counts, P195). */
    kept: keptFor(tenantId),
    /** The tenant's own row. The one read that keys on tenants.id rather than tenant_id. */
    tenant: () => d1.prepare("SELECT id, name, created_at FROM tenants WHERE id = ?1").bind(tenantId).first(),
    /** Make the tenant's own row, with its first rows, all or none. The one write to tenants (src/firstrun.js). */
    found: (name, list) => d1.batch([d1.prepare("INSERT OR IGNORE INTO tenants (id, name) VALUES (?1, ?2)").bind(tenantId, name), ...list.map(([sql, ...binds]) => statement(sql, binds))]),
    all: async (sql, ...binds) => { const r = await read(() => statement(sql, binds).all()); count(meter, sql, r && r.meta); return (r && r.results) || []; },
    // D1's first() reads the whole result and keeps its first row, and says nothing of what it read; all() does say.
    first: async (sql, ...binds) => { if (!meter) return read(() => statement(sql, binds).first()); const r = await read(() => statement(sql, binds).all()); count(meter, sql, r && r.meta); return ((r && r.results) || [])[0] ?? null; },
    run: async (sql, ...binds) => { const r = await statement(sql, binds).run(); count(meter, sql, r && r.meta); return r; },
    /** Several statements, all or none. Each is [sql, ...binds], tenant bound as ?1. */
    batch: async (list) => { const rs = await d1.batch(list.map(([sql, ...binds]) => statement(sql, binds))); (rs || []).forEach((r, i) => count(meter, list[i][0], r && r.meta)); return rs; },
  });
}

/** The handle for a request's tenant. The one place env.DB is read. */
export function dbFor(env, tenantId) {
  return tenantDb(env && env.DB, tenantId, meterOf(env));
}

// D1 refuses a LIKE or GLOB pattern longer than 50 bytes ("LIKE or GLOB pattern too complex"), where SQLite allows
// 50,000. A search builds its pattern here: "%term%" with % _ and \ made literal (pair it with ESCAPE '\'), cut
// to fit, never inside a character. A cut term still finds everything the whole term would.
export const LIKE_MAX_BYTES = 50;
const utf8 = new TextEncoder();
export function likeTerm(term) {
  let out = "%", size = 2;
  for (const ch of String(term == null ? "" : term)) {
    const piece = ch === "\\" || ch === "%" || ch === "_" ? "\\" + ch : ch;
    const n = utf8.encode(piece).length;
    if (size + n > LIKE_MAX_BYTES) break;
    out += piece; size += n;
  }
  return out + "%";
}

/** The words of a search, at most max of them, for a search that needs every word somewhere. */
export const searchWords = (q, max = 6) => String(q == null ? "" : q).slice(0, 200).split(/\s+/).filter(Boolean).slice(0, max);
