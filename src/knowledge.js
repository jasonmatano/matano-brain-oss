// What the workspace knows: preferences, decisions, rules, facts, and answers
// already given. Assistants read it before asking a person anything, and a
// decision answered in the queue is remembered here without anybody copying it.
// An entry is never edited or deleted; one that no longer holds is retired by a
// person and replaced by a new one, so what was believed when is on record.
import { HttpError, openEvent, closeEvent, requireActor, clientGate } from "./cards.js";
import { likeTerm, searchWords } from "./db.js";

// The Library (P159) adds fix (what fixed a problem or a client issue), sop, runbook, lesson and reference.
export const KINDS = ["preference", "decision", "answer", "rule", "fact", "fix", "sop", "runbook", "lesson", "reference"];
// What an entry is about, so the next time it happens it is found by its symptom, its client or its product.
const ABOUT = { title: 200, client: 120, product: 120, symptom: 400 };
const words = (v, name, max, required) => {
  if (v === undefined || v === null || v === "") { if (required) throw new HttpError(400, `${name} is needed`); return null; }
  if (typeof v !== "string") throw new HttpError(400, `${name} is text`);
  const t = v.trim();
  if (!t) { if (required) throw new HttpError(400, `${name} is needed`); return null; }
  if (t.length > max) throw new HttpError(400, `${name} is longer than ${max} characters`);
  return t;
};
const shape = (r) => ({
  id: r.id, kind: r.kind, question: r.question || null, text: r.text, topic: r.topic || null,
  source_card_id: r.source_card_id || null, created_by: r.created_by, created_by_kind: r.created_by_kind || null,
  created_at: r.created_at, retired_at: r.retired_at || null,
  title: r.title || null, client: r.client || null, product: r.product || null, symptom: r.symptom || null,
  ...(PROCEDURE.includes(r.kind) ? { steps: (() => { try { return JSON.parse(r.steps || "[]"); } catch { return []; } })(), owner: r.owner || null, review_on: r.review_on || null, supersedes_id: r.supersedes_id || null, version: r.version || 1 } : {}),
});
// SOPs and runbooks (P176, slice 2): a title (the task), numbered steps, an owner and a review day. A new version is a
// new entry that names the one it replaces; the old one retires as it is written, so every version stays on record.
export const PROCEDURE = ["sop", "runbook"];
export const REVIEW_DAYS = 90;
const MAX_STEPS = 40;
const stepsOf = (v) => {
  if (!Array.isArray(v) || !v.length) throw new HttpError(400, "steps is a list of one or more lines, in order");
  if (v.length > MAX_STEPS) throw new HttpError(400, `at most ${MAX_STEPS} steps`);
  return v.map((x, i) => {
    const t = typeof x === "string" ? x.trim() : "";
    if (!t) throw new HttpError(400, `step ${i + 1} is empty`);
    if (t.length > 400) throw new HttpError(400, `step ${i + 1} is longer than 400 characters`);
    return t;
  });
};
// How many versions there are up to this one: 1 plus the chain of entries it replaces.
const versionOf = async (db, id) => {
  let n = 1, at = await db.first("SELECT supersedes_id FROM knowledge WHERE tenant_id = ?1 AND id = ?2", id);
  while (at && at.supersedes_id && n < 200) { n++; at = await db.first("SELECT supersedes_id FROM knowledge WHERE tenant_id = ?1 AND id = ?2", at.supersedes_id); }
  return n;
};

/** Remember something. `source` ties it to the card or ask it came from. */
export async function remember(db, actor, input, source = {}) {
  const who = requireActor(actor);
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new HttpError(400, "send what to remember as an object");
  const unknown = Object.keys(input).filter((k) => !["kind", "text", "question", "topic", "steps", "owner", "review_on", "supersedes", ...Object.keys(ABOUT)].includes(k));
  if (unknown.length) throw new HttpError(400, `not a knowledge field: ${unknown.join(", ")}`);
  if (!KINDS.includes(input.kind)) throw new HttpError(400, `kind is one of ${KINDS.join(", ")}`);
  const proc = PROCEDURE.includes(input.kind);
  for (const k of ["steps", "owner", "review_on", "supersedes"]) if (!proc && input[k] !== undefined && input[k] !== null) throw new HttpError(400, `${k} is only for an sop or a runbook`);
  let steps = null, owner = null, reviewOn = null, replaces = null;
  if (proc) {
    if (!words(input.title, "title", ABOUT.title, false)) throw new HttpError(400, "an sop or runbook needs a title: the task it is for");
    steps = stepsOf(input.steps);
    owner = words(input.owner, "owner", 80, false);
    if (input.review_on !== undefined && input.review_on !== null && input.review_on !== "") {
      if (typeof input.review_on !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.review_on) || Number.isNaN(Date.parse(input.review_on))) throw new HttpError(400, "review_on is a day, YYYY-MM-DD");
      reviewOn = input.review_on;
    } else reviewOn = new Date(Date.now() + REVIEW_DAYS * 86400000).toISOString().slice(0, 10);
    if (input.supersedes !== undefined && input.supersedes !== null && input.supersedes !== "") {
      replaces = await db.first("SELECT id, kind, retired_at FROM knowledge WHERE tenant_id = ?1 AND id = ?2", String(input.supersedes));
      if (!replaces) throw new HttpError(404, "no such entry to replace");
      if (replaces.kind !== input.kind) throw new HttpError(400, `a new version of a ${replaces.kind} is a ${replaces.kind}, not an ${input.kind}`);
      if (replaces.retired_at) throw new HttpError(409, "that version is already retired: replace the newest one");
    }
  }
  const text = words(input.text, "text", 1200, true), question = words(input.question, "question", 400, input.kind === "answer"), topic = words(input.topic, "topic", 80, false);
  if (text.length < 8) throw new HttpError(400, "text is too short to mean anything later");
  const about = Object.fromEntries(Object.entries(ABOUT).map(([k, max]) => [k, words(input[k], k, max, false)]));
  if (about.client) await clientGate(db, about);
  const id = crypto.randomUUID();
  const said = Object.fromEntries(Object.entries(about).filter(([, v]) => v));
  const procSaid = proc ? { steps, owner, review_on: reviewOn, ...(replaces ? { supersedes: replaces.id } : {}) } : {};
  const ev = await openEvent(db, { cardId: source.card_id || null, subject: `knowledge:${id}`, actor: who, kind: "setting", changes: { remember: { kind: input.kind, question, text, topic, ...said, ...procSaid } } });
  await db.run("INSERT INTO knowledge (tenant_id, id, kind, question, text, topic, source_card_id, source_ask_id, created_by, created_by_kind, title, client, product, symptom, steps, owner, review_on, supersedes_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
    id, input.kind, question, text, topic, source.card_id || null, source.ask_id || null, who.name, who.kind, about.title, about.client, about.product, about.symptom,
    steps ? JSON.stringify(steps) : null, owner, reviewOn, replaces ? replaces.id : null);
  // The version it replaces retires as this one is written: a new version is the review, by a person or a session.
  if (replaces) await db.run("UPDATE knowledge SET retired_at = datetime('now'), retired_by = ?2 WHERE tenant_id = ?1 AND id = ?3 AND retired_at IS NULL", who.name, replaces.id);
  await closeEvent(db, ev, "done");
  return withVersion(db, shape(await db.first("SELECT * FROM knowledge WHERE tenant_id = ?1 AND id = ?2", id)));
}

/** What is known and still holds, newest first. `q` searches the question, the text, the topic and what it is about. */
export async function recall(db, { q, kind, topic, client, product, limit = 50, retired = false } = {}) {
  const where = ["tenant_id = ?1"], binds = [];
  const add = (sql, v) => { binds.push(v); where.push(sql.replace("?", `?${binds.length + 1}`)); };
  if (!retired) where.push("retired_at IS NULL");
  if (kind) { if (!KINDS.includes(kind)) throw new HttpError(400, `kind is one of ${KINDS.join(", ")}`); add("kind = ?", kind); }
  if (topic) add("topic = ?", topic);
  if (client) add("client = ?", String(client).trim().toLowerCase());
  if (product) add("product = ?", String(product).trim());
  if (q) {
    // Every word has to appear somewhere in the entry; % and _ in a word are literal.
    for (const w of searchWords(q)) {
      binds.push(likeTerm(w));
      const p = `?${binds.length + 1}`;
      where.push(`(${["question", "text", "topic", "title", "symptom", "product", "client", "steps", "owner"].map((c) => `${c} LIKE ${p} ESCAPE '\\'`).join(" OR ")})`);
    }
  }
  const n = Math.min(Math.max(Number.isInteger(limit) ? limit : 50, 1), 200);
  const rows = (await db.all(`SELECT * FROM knowledge WHERE ${where.join(" AND ")} ORDER BY created_at DESC, rowid DESC LIMIT ${n}`, ...binds)).map(shape);
  for (const k of rows) await withVersion(db, k);
  return rows;
}
const withVersion = async (db, k) => { if (PROCEDURE.includes(k.kind)) k.version = await versionOf(db, k.id); return k; };

/** SOPs and runbooks still in force whose review day has come, oldest review day first. */
export const dueForReview = (db, today = new Date().toISOString().slice(0, 10)) =>
  db.all("SELECT id, kind, title, owner, review_on FROM knowledge WHERE tenant_id = ?1 AND retired_at IS NULL AND kind IN ('sop', 'runbook') AND review_on IS NOT NULL AND review_on <= ?2 ORDER BY review_on, created_at", today);

/** What every assistant should carry into a session: how this person wants things done. */
export const standing = (db) => db.all("SELECT kind, text, topic FROM knowledge WHERE tenant_id = ?1 AND retired_at IS NULL AND kind IN ('preference', 'rule') ORDER BY created_at LIMIT 60");

/** It no longer holds. Only a person says so. */
export async function retire(db, actor, id) {
  const who = requireActor(actor);
  if (who.kind !== "person") throw new HttpError(403, "only a person retires what the workspace knows");
  const row = await db.first("SELECT id, retired_at FROM knowledge WHERE tenant_id = ?1 AND id = ?2", String(id || ""));
  if (!row) throw new HttpError(404, "no such entry");
  if (row.retired_at) throw new HttpError(409, "already retired");
  const ev = await openEvent(db, { subject: `knowledge:${row.id}`, actor: who, kind: "setting", changes: { retired: true } });
  await db.run("UPDATE knowledge SET retired_at = datetime('now'), retired_by = ?2 WHERE tenant_id = ?1 AND id = ?3", who.name, row.id);
  await closeEvent(db, ev, "done");
  return { retired: row.id };
}

const PLURAL = { fix: "Fixes", sop: "SOPs" };
/** Everything that still holds, as Markdown, for a person to read or to paste into another tool. */
export async function knowledgeMarkdown(db) {
  const all = await recall(db, { limit: 200 });
  const out = ["# What we know", ""];
  for (const kind of KINDS) {
    const mine = all.filter((k) => k.kind === kind);
    if (!mine.length) continue;
    out.push(`## ${PLURAL[kind] || `${kind[0].toUpperCase()}${kind.slice(1)}s`}`, "");
    for (const k of mine) {
      out.push(`- ${k.question ? `**${k.question}** ` : k.title ? `**${k.title}** ` : ""}${k.text}${k.topic ? ` (${k.topic})` : ""} [${k.created_at.slice(0, 10)}, ${k.created_by}]`);
      if (k.steps) out.push(...k.steps.map((t, i) => `  ${i + 1}. ${t}`), `  Version ${k.version}${k.owner ? `, owner ${k.owner}` : ""}${k.review_on ? `, review ${k.review_on}` : ""}`);
    }
    out.push("");
  }
  return out.join("\n");
}
