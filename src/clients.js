// Clients (P88): client work on the board.
//
// A client is a firm enrolled in the CRM. The CRM sends the list here; the Brain keeps only the link (key, name,
// CRM domain, Syncro customer id), never a copy of the client's records. Every card can name its client, so the
// board shows what is open for each one. Key events from the CRM (a signed agreement, a new Syncro ticket, a paid
// invoice, a proposal) come in through intake, which creates the client's card once and moves it on after that,
// with each event written on its log.
import { HttpError, requireActor, openEvent, closeEvent, createCard, updateCard, addNote, getCard } from "./cards.js";

export const SOURCES = ["agreement", "ticket", "invoice", "proposal"];
const MAX_CLIENTS = 500;
const text = (v, max) => (v === undefined || v === null || v === "" ? null : String(v).trim().slice(0, max));

/** The enrolled clients, by key. */
export async function listClients(db) {
  return db.all("SELECT key, name, crm_domain, syncro_customer_id, updated_at FROM clients WHERE tenant_id = ?1 ORDER BY key");
}

/** The CRM sends its enrolled clients. Each is added or updated by key; one missing from a later send is kept. */
export async function syncClients(db, actor, list) {
  const who = requireActor(actor);
  if (!Array.isArray(list)) throw new HttpError(400, "send the clients as a list");
  if (list.length > MAX_CLIENTS) throw new HttpError(400, `at most ${MAX_CLIENTS} clients in one send`);
  const rows = list.map((c, i) => {
    if (!c || typeof c !== "object") throw new HttpError(400, `client ${i + 1} is not an object`);
    const key = text(c.key, 120);
    if (!key) throw new HttpError(400, `client ${i + 1} has no key (its CRM domain)`);
    const id = c.syncro_customer_id === undefined || c.syncro_customer_id === null || c.syncro_customer_id === "" ? null : Number(c.syncro_customer_id);
    if (id !== null && !Number.isInteger(id)) throw new HttpError(400, `client ${key}: syncro_customer_id is a whole number`);
    return { key: key.toLowerCase(), name: text(c.name, 200) || key, crm_domain: text(c.crm_domain, 200), syncro_customer_id: id };
  });
  // P198 (card 4b6555ab): the CRM sends the whole list again and again, and each send used to write every row, one
  // statement after another, and twice met an already busy database. Only a client that is new or changed is
  // written now, all in one batch, and a send that changes nothing writes nothing (so it opens no event either).
  const had = new Map((await listClients(db)).map((c) => [c.key, c]));
  const seen = new Set();
  const changed = rows.filter((r) => {
    if (seen.has(r.key)) return false; seen.add(r.key);
    const o = had.get(r.key);
    return !o || o.name !== r.name || (o.crm_domain ?? null) !== r.crm_domain || (o.syncro_customer_id ?? null) !== r.syncro_customer_id;
  });
  if (changed.length) {
    const ev = await openEvent(db, { subject: "clients", actor: who, kind: "setting", changes: { clients: changed.map((r) => r.key) } });
    await db.batch(changed.map((r) => [
      "INSERT INTO clients (tenant_id, key, name, crm_domain, syncro_customer_id, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6)"
      + " ON CONFLICT (tenant_id, key) DO UPDATE SET name = excluded.name, crm_domain = excluded.crm_domain,"
      + " syncro_customer_id = excluded.syncro_customer_id, updated_by = excluded.updated_by, updated_at = datetime('now')",
      r.key, r.name, r.crm_domain, r.syncro_customer_id, who.name,
    ]));
    await closeEvent(db, ev, "done");
  }
  return { clients: rows.length, changed: changed.length };
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * One event from the CRM for an enrolled client. The first event for a source and ref creates the card (in the
 * inbox for a coordinator to sort, or Ready for the owner named); every later one writes the event on that card's
 * log and replaces its next step. Only an assistant or a token sends these: a person adds client work by hand.
 */
export async function intake(db, actor, input) {
  const who = requireActor(actor);
  if (who.kind !== "assistant") throw new HttpError(403, "intake is for the CRM; a person adds client work as a card with a client");
  const b = input && typeof input === "object" ? input : {};
  const source = String(b.source || "").toLowerCase();
  if (!SOURCES.includes(source)) throw new HttpError(400, `source is one of ${SOURCES.join(", ")}`);
  const ref = text(b.ref, 120), event = text(b.event, 60);
  if (!ref) throw new HttpError(400, "ref is the agreement, ticket, invoice or proposal number");
  if (!event) throw new HttpError(400, "event says what happened (signed, opened, paid)");
  const client = text(b.client, 120);
  if (!client) throw new HttpError(400, "client is the enrolled client's key");
  const known = await db.first("SELECT key FROM clients WHERE tenant_id = ?1 AND key = ?2", client.toLowerCase());
  if (!known) {
    const all = await listClients(db);
    throw new HttpError(400, `"${client}" is not an enrolled client. Clients: ${all.map((c) => c.key).join(", ") || "none yet"}.`);
  }
  const cardRef = `${source}:${ref}`;
  const line = `${cap(source)} ${ref}: ${event}.${b.detail ? " " + text(b.detail, 3000) : ""}`;
  const found = await db.first("SELECT id, version FROM cards WHERE tenant_id = ?1 AND ref = ?2 ORDER BY created_at LIMIT 1", cardRef);
  if (found) {
    await addNote(db, who, found.id, line);
    if (b.action) {
      const now = await getCard(db, found.id);
      await updateCard(db, who, found.id, now.version, { action: text(b.action, 2000) });
    }
    return { created: false, card_id: found.id };
  }
  const title = text(b.title, 200);
  if (!title) throw new HttpError(400, "the first event for a ref needs a title for its card");
  const card = await createCard(db, who, {
    title, client: known.key, ref: cardRef, lane: b.owner ? "queued" : "inbox",
    ...(b.owner ? { owner: text(b.owner, 120) } : {}),
    ...(b.detail ? { detail: text(b.detail, 20000) } : {}),
    ...(b.action ? { action: text(b.action, 2000) } : {}),
  });
  await addNote(db, who, card.id, line);
  return { created: true, card_id: card.id };
}
