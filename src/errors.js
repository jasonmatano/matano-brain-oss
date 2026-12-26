// Unexpected errors, kept (P184, card 7fd9284b). The Worker answers a person or an assistant with "internal error"
// and nothing more, and its console log is read only in the Cloudflare dashboard. So each unexpected error is also
// kept in the errors table of the workspace the site serves (ACCESS_TENANT): the method, the path without its query
// string (a token can ride there), and what was thrown, cut short. Keeping it never throws: the answer goes out
// whatever happens here. An Engineer's check_in lists the last day of them (src/work.js).
import { dbFor } from "./db.js";
import { openEvent, closeEvent } from "./cards.js";

const BRAIN = { name: "Brain", kind: "assistant" };

/** Keep one error. Never throws. */
export async function keepError(env, request, e) {
  try {
    const tenant = env && env.ACCESS_TENANT;
    if (!tenant) return;
    const db = dbFor(env, tenant);
    const path = new URL(request.url).pathname.slice(0, 200);
    const message = String((e && e.name ? e.name + ": " + e.message : e) || "unknown").slice(0, 500);
    const stack = e && e.stack ? String(e.stack).split("\n").slice(1, 6).map((s) => s.trim()).join("\n").slice(0, 1000) : null;
    const ev = await openEvent(db, { subject: "error", actor: BRAIN, kind: "setting", changes: { error: { method: request.method, path } } });
    await db.run("INSERT INTO errors (tenant_id, method, path, message, stack) VALUES (?1, ?2, ?3, ?4, ?5)", request.method, path, message, stack);
    await closeEvent(db, ev, "done");
  } catch (k) {
    console.error("an error could not be kept: " + String((k && k.message) || k));
  }
}

// P199: a request that reads this many rows or more is kept as a heavy read. D1 refuses work once a database has read
// too much in a 10 second window, and the request it refuses is often not the one that read it all.
export const HEAVY_ROWS = 50000;
// The same method and path is kept at most once in this long, per database, so a heavy poll cannot fill the table.
const HEAVY_EVERY_MS = 10 * 60 * 1000;

/** Keep a request that read HEAVY_ROWS or more (its meter from src/db.js metered()). Never throws. */
export async function keepHeavy(env, request, meter, now = Date.now()) {
  try {
    const tenant = env && env.ACCESS_TENANT;
    if (!tenant || !meter || meter.rows < HEAVY_ROWS) return;
    const path = (new URL(request.url).pathname + (meter.label ? " " + meter.label : "")).slice(0, 200);
    const db = dbFor(env, tenant);
    const key = "heavy " + request.method + " " + path;
    if (db.kept.has(key) && now - db.kept.get(key) < HEAVY_EVERY_MS) return;
    db.kept.set(key, now);
    const message = (`Heavy read: ${meter.rows} rows in ${meter.statements} statements. Most: `
      + meter.top.map((t) => `${t.rows} ${t.sql}`).join("; ")).slice(0, 500);
    const ev = await openEvent(db, { subject: "error", actor: BRAIN, kind: "setting", changes: { heavy: { method: request.method, path } } });
    await db.run("INSERT INTO errors (tenant_id, method, path, message, stack) VALUES (?1, ?2, ?3, ?4, NULL)", request.method, path, message);
    await closeEvent(db, ev, "done");
  } catch (k) {
    console.error("a heavy read could not be kept: " + String((k && k.message) || k));
  }
}

/** P224: a CRM read that Ask the Brain was refused, kept with the status only (never a key). Never throws. */
export async function keepAskRefusal(db, message) {
  try {
    const ev = await openEvent(db, { subject: "error", actor: BRAIN, kind: "setting", changes: { error: { method: "POST", path: "/api/ask" } } });
    await db.run("INSERT INTO errors (tenant_id, method, path, message, stack) VALUES (?1, ?2, ?3, ?4, NULL)", "POST", "/api/ask", String(message).slice(0, 500));
    await closeEvent(db, ev, "done");
  } catch (k) {
    console.error("a CRM refusal could not be kept: " + String((k && k.message) || k));
  }
}

// The usage review (25 Dec 2026): an ask turned away for its format left no trace, so nobody could see which rule
// trips assistants most. Only the rule is kept, never the ask's own words.
const REFUSED = "ask_person";
/** Keep why an ask was refused. Never throws. */
export async function keepAskRefused(db, why) {
  try {
    const ev = await openEvent(db, { subject: "error", actor: BRAIN, kind: "setting", changes: { error: { method: "ASK", path: REFUSED } } });
    await db.run("INSERT INTO errors (tenant_id, method, path, message, stack) VALUES (?1, ?2, ?3, ?4, NULL)", "ASK", REFUSED, String(why).split("\n")[0].replace(/"[^"]*"/g, '"..."').slice(0, 300));
    await closeEvent(db, ev, "done");
  } catch (k) {
    console.error("a refused ask could not be kept: " + String((k && k.message) || k));
  }
}
/** How often each rule refused an ask in the last 7 days, most often first. */
export const askRefusals = (db) =>
  db.all("SELECT message AS why, COUNT(*) AS times FROM errors WHERE tenant_id = ?1 AND at >= datetime('now', '-7 days') AND path = ?2 GROUP BY message ORDER BY times DESC, why LIMIT 10", REFUSED);

/** The errors kept in the last day, newest first. A refused ask is not an error of the Brain's, so it is counted apart. */
export const recentErrors = (db, limit = 20) =>
  db.all("SELECT at, method, path, message, stack FROM errors WHERE tenant_id = ?1 AND at >= datetime('now', '-1 day') AND path <> ?3 ORDER BY id DESC LIMIT ?2", limit, REFUSED);
