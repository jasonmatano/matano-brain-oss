// THE ONLY FILE THAT TOUCHES THE FILE BUCKET.
//
// A file belongs to one card in one workspace. Its bytes are stored under
// `<tenant>/<id>`, a key built here from the tenant-bound database handle and
// never from anything a caller sends, so one workspace cannot name another's
// file. It is served only to somebody signed in to that workspace, with
// headers that stop a browser from running it as a page. What may be stored is
// a short list of photo, video and PDF types; an SVG or an HTML file is
// refused because either can carry script.
import { HttpError, getCard, openEvent, closeEvent, requireActor, addNote } from "./cards.js";
import { getCardWithAsks } from "./asks.js";
import { zipEntries, unzipEntry } from "./zip.js";

const MB = 1024 * 1024;
/** What may be stored, and how large. */
export const TYPES = {
  "image/png": 25 * MB, "image/jpeg": 25 * MB, "image/gif": 25 * MB, "image/webp": 25 * MB, "image/heic": 25 * MB,
  "video/mp4": 95 * MB, "video/quicktime": 95 * MB, "video/webm": 95 * MB,
  "application/pdf": 25 * MB,
  // Voice notes (P117, the Dec 3 review): an iPhone voice memo is audio/mp4 (.m4a); the others cover recorders and browsers.
  "audio/mp4": 50 * MB, "audio/x-m4a": 50 * MB, "audio/mpeg": 50 * MB, "audio/wav": 50 * MB, "audio/webm": 50 * MB, "audio/aac": 50 * MB, "audio/ogg": 50 * MB,
  // Mail for Outlook troubleshooting, and Markdown (P192, card 60a02bb1). Never text/plain: a cross-site form can send it.
  "message/rfc822": 25 * MB, "application/vnd.ms-outlook": 25 * MB, "text/markdown": 5 * MB,
};
// A browser that does not know a type sends application/octet-stream; for these the name says what it is.
const BY_NAME = { eml: "message/rfc822", msg: "application/vnd.ms-outlook", md: "text/markdown", markdown: "text/markdown" };
// Types shown as readable text, and handed to an assistant as words.
const TEXT = new Set(["text/markdown", "message/rfc822"]);
/** The longest log line. A longer note is kept whole in an .md file (longNote). */
export const NOTE_MAX = 4000;
const MAX_PER_CARD = 60;
/** The largest image handed to an assistant inside an MCP answer. */
const MAX_INLINE = 3 * MB;

function bucketOf(env) {
  const b = env && env.FILES;
  if (!b || typeof b.put !== "function") throw new HttpError(503, "file storage is not set up for this workspace yet");
  return b;
}
const keyOf = (db, id) => `${db.tenantId}/${id}`;

// MCP client registrations (src/oauth.js, P98) live here too, under a prefix no tenant id can take. A registration
// belongs to no workspace yet: the person picks theirs when they sign in to approve it.
const CLIENTS = "oauth-clients/";
/** Whether there is a bucket to keep registrations in. */
export const canKeepClients = (env) => !!(env && env.FILES && typeof env.FILES.put === "function");
export async function putClient(env, id, record) { await bucketOf(env).put(CLIENTS + id, JSON.stringify(record)); }
export async function getClient(env, id) {
  if (!canKeepClients(env)) return null;
  const o = await env.FILES.get(CLIENTS + id);
  return o ? JSON.parse(await o.text()) : null;
}
const cleanName = (v) => String(v || "").split(/[\\/]/).pop().replace(/[\u0000-\u001f"]/g, "").trim().slice(0, 150) || "file";
const shape = (r) => ({
  id: r.id, card_id: r.card_id, log_id: r.log_id || null, name: r.name, type: r.type, size: r.size,
  uploaded_by: r.uploaded_by, uploaded_by_kind: r.uploaded_by_kind || null, agent: r.agent || null, created_at: r.created_at, url: `/api/files/${r.id}`,
});
const rowOf = (db, id) => db.first("SELECT * FROM files WHERE tenant_id = ?1 AND id = ?2 AND removed_at IS NULL", String(id || ""));

/** Store a file on a card. `body` is the request's own stream; `size` its declared length. */
export async function putFile(db, env, actor, cardId, { name, type, size, body }) {
  const who = requireActor(actor);
  const bucket = bucketOf(env);
  let kind = String(type || "").split(";")[0].trim().toLowerCase();
  if (kind === "application/octet-stream") kind = BY_NAME[String(name || "").split(".").pop().toLowerCase()] || kind;
  if (!(kind in TYPES)) throw new HttpError(415, `that kind of file is not taken; send one of ${Object.keys(TYPES).join(", ")}`);
  if (!Number.isInteger(size) || size <= 0) throw new HttpError(411, "say how large the file is (Content-Length)");
  if (size > TYPES[kind]) throw new HttpError(413, `that file is larger than ${TYPES[kind] / MB} MB`);
  if (!body) throw new HttpError(400, "the file is empty");
  const card = await getCard(db, cardId);
  const have = await db.first("SELECT COUNT(*) AS n FROM files WHERE tenant_id = ?1 AND card_id = ?2 AND removed_at IS NULL", card.id);
  if (have && have.n >= MAX_PER_CARD) throw new HttpError(400, `a card holds at most ${MAX_PER_CARD} files`);
  const id = crypto.randomUUID(), clean = cleanName(name);
  const ev = await openEvent(db, { cardId: card.id, actor: who, kind: "note", changes: { file: { id, name: clean, type: kind, size } } });
  try {
    const stored = await bucket.put(keyOf(db, id), body, { httpMetadata: { contentType: kind } });
    // The declared length is what was checked. If more arrived than was declared, it does not stay.
    if (stored && Number.isFinite(stored.size) && stored.size !== size) {
      await bucket.delete(keyOf(db, id));
      throw new HttpError(400, "the file is not the size it said it was");
    }
    await db.run("INSERT INTO files (tenant_id, id, card_id, name, type, size, uploaded_by, uploaded_by_kind) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
      id, card.id, clean, kind, size, who.name, who.kind);
  } catch (e) {
    await closeEvent(db, ev, "refused", String((e && e.message) || e).slice(0, 200));
    throw e;
  }
  await closeEvent(db, ev, "done");
  return shape(await rowOf(db, id));
}

/**
 * A file from an assistant over MCP: the bytes come base64 in the call. Smaller
 * than a browser upload, because a whole picture travels inside one message.
 */
export const ASSISTANT_MAX = 8 * MB;
export async function putFileBase64(db, env, actor, cardId, { name, type, data }) {
  if (typeof data !== "string" || !data) throw new HttpError(400, "data is the file, base64");
  const clean = data.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) throw new HttpError(400, "data is not base64");
  const size = Math.floor(clean.length * 3 / 4) - (clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0);
  if (size > ASSISTANT_MAX) throw new HttpError(413, `a file sent this way is at most ${ASSISTANT_MAX / MB} MB`);
  // The check above lets through a bad length or a misplaced "=", which atob refuses (P211).
  let text;
  try { text = atob(clean); } catch { throw new HttpError(400, "data is not base64"); }
  const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
  return putFile(db, env, actor, cardId, { name, type, size: bytes.length, body: bytes });
}

// A zip is unpacked and never kept (card e485b324, the owner, 23 Dec 2026): each file inside becomes a file on the card.
// Read whole in memory, so smaller than a video may be.
export const ZIP_MAX = 40 * MB;
export const ZIP_TYPES = new Set(["application/zip", "application/x-zip-compressed"]);
const ZIP_FILES = 40, ZIP_UNPACKED = 100 * MB;
const IN_ZIP = {
  ...BY_NAME, png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", heic: "image/heic",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", pdf: "application/pdf",
  m4a: "audio/mp4", mp3: "audio/mpeg", wav: "audio/wav", aac: "audio/aac", ogg: "audio/ogg",
};
// Names for a log line, cut so both lists fit one line.
const nameList = (list) => { let out = "", n = 0; for (const x of list) { if (out.length + x.length > 1700) break; out += (n++ ? ", " : "") + x; } return n < list.length ? `${out} and ${list.length - n} more` : out; };

/**
 * Unpack a zip onto a card. Its folders stay in the names ("before - front.png"). The log says what arrived and
 * what was skipped; from a person that line is an instruction, so it reaches the agent holding the card.
 */
export async function putZip(db, env, actor, cardId, { name, size, body }) {
  const who = requireActor(actor);
  bucketOf(env);
  if (!Number.isInteger(size) || size <= 0) throw new HttpError(411, "say how large the file is (Content-Length)");
  if (size > ZIP_MAX) throw new HttpError(413, `that zip is larger than ${ZIP_MAX / MB} MB`);
  const card = await getCard(db, cardId);
  const bytes = new Uint8Array(await new Response(body).arrayBuffer());
  if (bytes.length !== size) throw new HttpError(400, "the file is not the size it said it was");
  const files = [], skipped = [];
  let unpacked = 0;
  for (const e of zipEntries(bytes)) {
    const parts = e.name.split(/[\\/]/), last = parts[parts.length - 1];
    // Folders, and what a Mac or Windows adds on its own, are not worth a word.
    if (e.dir || parts.includes("__MACOSX") || last.startsWith("._") || last === ".DS_Store" || last === "Thumbs.db" || last === "desktop.ini") continue;
    const type = Object.hasOwn(IN_ZIP, last.split(".").pop().toLowerCase()) ? IN_ZIP[last.split(".").pop().toLowerCase()] : null;
    const why = parts.includes("..") || parts[0] === "" || /^[a-z]:/i.test(e.name) ? "its path leaves the folder"
      : e.link ? "a link" : e.locked ? "locked with a password" : /\.zip$/i.test(last) ? "a zip inside the zip" : !type ? "not a kind of file the Brain takes"
      : !e.size ? "empty" : e.size > Math.min(TYPES[type], ZIP_MAX) ? `larger than ${Math.min(TYPES[type], ZIP_MAX) / MB} MB`
      : files.length >= ZIP_FILES ? `only ${ZIP_FILES} files are taken from one zip` : unpacked + e.size > ZIP_UNPACKED ? `over ${ZIP_UNPACKED / MB} MB unpacked` : null;
    const shown = parts.filter(Boolean).join(" - ").replace(/[\u0000-\u001f"]/g, "").trim().slice(-150);
    if (why) { skipped.push(`${shown} (${why})`); continue; }
    unpacked += e.size;
    try {
      const data = await unzipEntry(bytes, e);
      files.push(await putFile(db, env, actor, card.id, { name: shown, type, size: data.length, body: data }));
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      skipped.push(`${shown} (${err.message})`);
    }
  }
  const missed = skipped.length ? ` Skipped ${skipped.length}: ${nameList(skipped)}.` : "";
  if (!files.length) throw new HttpError(400, `nothing in that zip could be put on the card.${missed}`);
  const text = `Unpacked ${cleanName(name)}: ${files.length} ${files.length === 1 ? "file is" : "files are"} now on this card: ${nameList(files.map((f) => f.name))}.${missed}`;
  const line = await addNote(db, actor, card.id, text, { kind: who.kind === "person" && card.owner ? "instruction" : "note", repeat: true });
  for (let i = 0; i < files.length; i += 10) await attachToLine(db, actor, card.id, line.id, files.slice(i, i + 10).map((f) => f.id));
  return { files, skipped, line_id: line.id };
}

/** A card's files, oldest first. */
export async function listFiles(db, cardId) {
  // agent: the registered agent that wrote the log line the file is on (P117), so the card says who attached it.
  return (await db.all("SELECT *, (SELECT l.agent FROM card_log l WHERE l.tenant_id = ?1 AND l.id = files.log_id) AS agent FROM files WHERE tenant_id = ?1 AND card_id = ?2 AND removed_at IS NULL ORDER BY created_at, rowid", cardId)).map(shape);
}

/** A card with what is asked of a person on it and its files. */
/** The newest log lines an assistant gets of a long card. */
export const RECENT_LOG = 30;
/**
 * A long card as an assistant reads it: when its summary is current, the newest lines and every line a person wrote,
 * with how many were left out. With no current summary, or when it asks, the whole log.
 */
export function shortLog(card, whole = false) {
  const n = card.log.length, st = card.summary_state;
  if (whole || !st || st.due || n <= RECENT_LOG) return card;
  const log = card.log.filter((l, i) => i >= n - RECENT_LOG || l.actor_kind === "person");
  if (log.length === n) return card;
  return { ...card, log, log_left_out: `${n - log.length} older lines by assistants are left out; the summary covers them. Call get_card with whole_log true to read them.` };
}

export async function cardFull(db, id) {
  const card = await getCardWithAsks(db, id);
  return { ...card, files: await listFiles(db, card.id) };
}

/** Tie files already on the card to the log line they were sent with. A file is tied once. */
export async function attachToLine(db, actor, cardId, lineId, ids) {
  const who = requireActor(actor);
  if (!Array.isArray(ids) || ids.length > 10 || ids.some((i) => typeof i !== "string")) throw new HttpError(400, "files is a list of at most 10 file ids");
  if (!ids.length) return [];
  const ev = await openEvent(db, { cardId, actor: who, kind: "note", changes: { files_on_line: { line: lineId, files: ids } } });
  for (const id of ids) {
    await db.run("UPDATE files SET log_id = ?2 WHERE tenant_id = ?1 AND id = ?3 AND card_id = ?4 AND log_id IS NULL AND removed_at IS NULL", lineId, id, cardId);
  }
  await closeEvent(db, ev, "done");
  return ids;
}

const RANGE = /^bytes=(\d*)-(\d*)$/;
/**
 * The bytes of a file, for somebody already known to be in this workspace.
 * Answers a Range request (a browser playing a video asks for one).
 */
export async function readFile(db, env, id, rangeHeader = null) {
  const bucket = bucketOf(env);
  const row = await rowOf(db, id);
  if (!row) throw new HttpError(404, "no such file");
  let range = null;
  const m = rangeHeader ? RANGE.exec(String(rangeHeader).trim()) : null;
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(row.size - Number(m[2]), 0);
    const end = m[1] && m[2] ? Math.min(Number(m[2]), row.size - 1) : row.size - 1;
    if (start <= end && start < row.size) range = { offset: start, length: end - start + 1 };
  }
  const obj = await bucket.get(keyOf(db, row.id), range ? { range } : undefined);
  if (!obj) throw new HttpError(404, "no such file");
  return { file: shape(row), body: obj.body, range, object: obj };
}

/** Headers for sending a file to a browser: its own type, never sniffed, never run as a page, never cached by anyone but the reader. */
export function fileHeaders(file, range) {
  const h = {
    "content-type": file.type === "text/markdown" ? "text/plain; charset=utf-8" : file.type, "x-content-type-options": "nosniff", "cache-control": "private, max-age=3600",
    "content-security-policy": "default-src 'none'; sandbox", "content-disposition": `inline; filename="${file.name.replace(/[^\x20-\x7e]/g, "_")}"`,
    "accept-ranges": "bytes", "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow",
    "content-length": String(range ? range.length : file.size),
  };
  if (range) h["content-range"] = `bytes ${range.offset}-${range.offset + range.length - 1}/${file.size}`;
  return h;
}

/** A person removes any file; an assistant only one it put there. The row stays, marked; the bytes go. */
export async function removeFile(db, env, actor, id) {
  const who = requireActor(actor);
  const bucket = bucketOf(env);
  const row = await rowOf(db, id);
  if (!row) throw new HttpError(404, "no such file");
  if (who.kind !== "person" && row.uploaded_by !== who.name) throw new HttpError(403, "an assistant removes only a file it added");
  const ev = await openEvent(db, { cardId: row.card_id, actor: who, kind: "note", changes: { file_removed: { id: row.id, name: row.name } } });
  await db.run("UPDATE files SET removed_at = datetime('now') WHERE tenant_id = ?1 AND id = ?2", row.id);
  await bucket.delete(keyOf(db, row.id));
  await closeEvent(db, ev, "done");
  return { removed: row.id };
}

/** For an assistant over MCP: a picture as a picture it can look at, anything else as what it is and where. */
export async function fileForAssistant(db, env, id) {
  const { file, object } = await readFile(db, env, id);
  const about = `${file.name} (${file.type}, ${Math.round(file.size / 1024)} KB) on card ${file.card_id}, added by ${file.uploaded_by} at ${file.created_at}.`;
  if (TEXT.has(file.type) && file.size <= MAX_INLINE) return { content: [{ type: "text", text: about }, { type: "text", text: await new Response(object.body).text() }] };
  if (!file.type.startsWith("image/") || file.type === "image/heic" || file.size > MAX_INLINE) {
    return { content: [{ type: "text", text: `${about} It is not a picture small enough to show here; a person can open it at ${file.url}.` }] };
  }
  const bytes = new Uint8Array(await object.arrayBuffer());
  let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { content: [{ type: "text", text: about }, { type: "image", data: btoa(bin), mimeType: file.type }] };
}

/**
 * A log line, or for words past NOTE_MAX, the whole text kept in an .md file on the card and a short line
 * pointing to it with how it begins (P192, card 60a02bb1). With no file storage it is refused as before.
 */
export async function longNote(db, env, actor, cardId, text, opts = {}) {
  if (typeof text !== "string" || text.length <= NOTE_MAX || !canKeepClients(env)) return addNote(db, actor, cardId, text, opts);
  const card = await getCard(db, cardId);
  const name = `note-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-")}.md`;
  const bytes = new TextEncoder().encode(text);
  const f = await putFile(db, env, actor, card.id, { name, type: "text/markdown", size: bytes.length, body: bytes });
  const head = `Long note (${text.length} characters), kept whole in ${name}. It begins:\n\n`;
  const line = await addNote(db, actor, card.id, head + text.slice(0, 1200).trimEnd() + "...", opts);
  await attachToLine(db, actor, card.id, line.id, [f.id]);
  return line;
}
