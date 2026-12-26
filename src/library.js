// The Library (P159, slice 1 of the second brain, card 87536362). One search over everything kept: what the workspace
// knows (fixes, decisions, rules, facts, and the SOPs and runbooks of slice 2), the daily notes, and the cards. And the
// one step that keeps a solved problem from being retyped: "What fixed it?" when a card closes files a fix entry with
// the card's title, client and a link back.
import { HttpError, getCard, listCards, addNote, requireActor } from "./cards.js";
import { remember, recall } from "./knowledge.js";
import { listNotes } from "./notes.js";

const PLACES = ["knowledge", "notes", "cards", "sops", "clients"];

/** Search the Library. With nothing typed it opens on the newest knowledge and notes; the board is for open cards. */
export async function searchLibrary(db, { q, in: where, kind, client, limit = 30 } = {}) {
  const words = typeof q === "string" ? q.trim().slice(0, 200) : "";
  if (where && !PLACES.includes(where)) throw new HttpError(400, `in is one of ${PLACES.join(", ")}`);
  const n = Math.min(Math.max(Number.isInteger(limit) ? limit : 30, 1), 100);
  // The SOPs and runbooks tab (P176): every one still in force, by title, found by its task or a word in its steps.
  if (where === "sops") {
    const all = [...await recall(db, { q: words || undefined, kind: "sop", limit: 200 }), ...await recall(db, { q: words || undefined, kind: "runbook", limit: 200 })];
    return { q: words, knowledge: all.sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""))), notes: [], cards: [] };
  }
  // The Clients tab (P178): troubleshooting by client. With no client it lists them, busiest first; one client shows its
  // fixes and its Problem and Ticket cards; a symptom with no client searches the fixes of every client.
  if (where === "clients") return byClient(db, words, client);
  const want = (p) => !where || where === p;
  const knowledge = want("knowledge") ? await recall(db, { q: words || undefined, kind: kind || undefined, client: client || undefined, limit: n }) : [];
  // Notes and cards match every word, as knowledge does, so "brother printer" finds "the Brother printer at the salon".
  const all = (text) => words.split(/\s+/).filter(Boolean).every((w) => String(text || "").toLowerCase().includes(w.toLowerCase()));
  let notes = [];
  if (want("notes") && !client && !kind) {
    const first = words.split(/\s+/).filter(Boolean)[0];
    notes = (await listNotes(db, { q: first, limit: words ? 300 : 10 })).filter((x) => all(x.text)).slice(0, n);
  }
  let cards = [];
  if (want("cards") && words && !kind) {
    const first = words.split(/\s+/).filter(Boolean)[0];
    cards = (await listCards(db, { q: first, client: client || undefined, limit: 300 }))
      .filter((c) => all([c.title, c.summary, c.detail, c.ref].join(" ")))
      .slice(0, n)
      .map((c) => ({ id: c.id, title: c.title, lane: c.lane, type: c.type, client: c.client, owner: c.owner, summary: c.summary, updated_at: c.updated_at }));
  }
  return { q: words, knowledge, notes, cards };
}

async function byClient(db, words, client) {
  if (client) {
    const key = String(client).trim().toLowerCase();
    const c = await db.first("SELECT key, name, syncro_customer_id FROM clients WHERE tenant_id = ?1 AND key = ?2", key);
    if (!c) throw new HttpError(404, `${key} is not an enrolled client`);
    const knowledge = await recall(db, { q: words || undefined, kind: "fix", client: key, limit: 200 });
    const cards = (await db.all("SELECT id, title, lane, type, client, owner, summary, updated_at FROM cards WHERE tenant_id = ?1 AND client = ?2 AND type IN ('problem', 'ticket') ORDER BY updated_at DESC LIMIT 200", key))
      .filter((x) => !words || words.split(/\s+/).every((w) => [x.title, x.summary].join(" ").toLowerCase().includes(w.toLowerCase())));
    return { q: words, client: { key: c.key, name: c.name, syncro_customer_id: c.syncro_customer_id ?? null }, knowledge, notes: [], cards };
  }
  if (words) return { q: words, knowledge: (await recall(db, { q: words, kind: "fix", limit: 200 })).filter((k) => k.client), notes: [], cards: [] };
  const fixes = new Map((await db.all("SELECT client, COUNT(*) AS n FROM knowledge WHERE tenant_id = ?1 AND kind = 'fix' AND retired_at IS NULL AND client IS NOT NULL GROUP BY client")).map((r) => [r.client, r.n]));
  const cards = new Map((await db.all("SELECT client, COUNT(*) AS n FROM cards WHERE tenant_id = ?1 AND client IS NOT NULL AND type IN ('problem', 'ticket') GROUP BY client")).map((r) => [r.client, r.n]));
  const clients = (await db.all("SELECT key, name FROM clients WHERE tenant_id = ?1 ORDER BY key"))
    .map((c) => ({ key: c.key, name: c.name, fixes: fixes.get(c.key) || 0, cards: cards.get(c.key) || 0 }))
    .sort((a, b) => (b.fixes + b.cards) - (a.fixes + a.cards) || a.key.localeCompare(b.key));
  return { q: "", clients, knowledge: [], notes: [], cards: [] };
}

const strip = (title) => String(title || "").replace(/^(?:Board problem|Problem|Ticket):\s*/i, "").trim();

/** What fixed it: one line from the person (or a session) closing the card, kept as a fix in the Library and in the card's log. */
export async function recordFix(db, actor, cardId, input) {
  requireActor(actor);
  const text = input && typeof input.text === "string" ? input.text.trim() : "";
  if (!text) throw new HttpError(400, "say what fixed it, in a line");
  const card = await getCard(db, String(cardId || ""));
  if (!card) throw new HttpError(404, "no such card");
  const about = strip(card.title).slice(0, 200) || card.title.slice(0, 200);
  const entry = await remember(db, actor, {
    kind: "fix", text, title: about, symptom: about.slice(0, 400),
    ...(card.client ? { client: card.client } : {}),
    ...(input.product ? { product: input.product } : {}),
  }, { card_id: card.id });
  await addNote(db, actor, card.id, "What fixed it: " + text);
  return { entry };
}
