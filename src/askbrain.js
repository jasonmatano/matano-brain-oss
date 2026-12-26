// Ask the Brain (P220, card ae1dff3e). The owner, 11 Dec: a chat bubble in the corner of the board where a person asks a status
// question (are the new mailboxes being warmed yet, where is the app's iOS build) and gets an answer right away,
// without going back to the assistants. He chose "Claude answers from the board".
//
// The question's words find the closest cards (title, area, summary, action, detail, ref), each with its latest log
// lines and open asks, and the closest entries of what the workspace knows. That goes to Claude, which answers in a
// sentence or two and names the cards it used. Nothing matching is said plainly without a call. Without
// ANTHROPIC_API_KEY, or when the call fails, the closest cards still come back so the person can open them.
// It only reads: nothing is written, so there is no event to record.
//
// P223 (card 4ddf236f, the owner 11 Dec: "CRM now, Syncro next"). With CRM_ORIGIN and the CRM's service token
// (CRM_ACCESS_CLIENT_ID, CRM_ACCESS_CLIENT_SECRET) set, Claude can also read the CRM: find a business, open one
// firm's record, its proposals, and the spec sites built. The token is a CRM member with the readonly role, so the CRM refuses
// any write; and the Brain only ever sends GET, to four fixed paths. Facts from the CRM are cited as the CRM's.
//
// P230 (card 2216c728, the owner 11 Dec: "Then Syncro, read only (tickets, customers, invoices), with its own read-only API
// key. Each answer says which system it came from."). With SYNCRO_ORIGIN and SYNCRO_API_TOKEN set, Claude can also
// find a Syncro customer, read its tickets, one ticket with its newest comments, and its invoices. Only GET, to fixed
// paths, with the key in a header. Nothing is kept: each answer reads Syncro live, and its facts are cited as Syncro's.
import { HttpError } from "./cards.js";
import { dayIn, zoneOf } from "./zone.js";
import { keepAskRefusal } from "./errors.js";
import { likeTerm } from "./db.js";

const LANE_NAME = { inbox: "Inbox", needs: "Needs you", progress: "Working", staging: "Ready for release", queued: "Ready", pending: "Snoozed", parked: "Parked", backlog: "Backlog", done: "Done" };
const MAX_Q = 500;
const MAX_WORDS = 8;
const TOP_CARDS = 6;
const TOP_KNOWN = 4;
const LINES = 4;
// Words that say nothing about which work is meant.
const SKIP = new Set(("a an and any are as at be been being but by can com could did do does doing done for from get got had has have how i if in "
  + "into is it its just me my net no not of on or org our out over please s so status still tell than that the their them then there these "
  + "they this those to up update us was we were what whats when where which who why will with would yet you your going happening anything "
  + "something about latest know").split(" "));

const noDashes = (s) => String(s).replace(/\s*[\u2013\u2014]\s*/g, ", ");
const clip = (s, n) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "\u2026" : t; };
const likeOf = likeTerm; // within D1's 50 bytes (src/db.js)

/** The words of a question that can find work, lowercased, in order, at most eight. */
export function keywordsOf(q) {
  const out = [];
  for (const w of String(q || "").toLowerCase().replace(/['’]/g, "").match(/[a-z0-9]+/g) || []) {
    if (w.length < 3 || SKIP.has(w) || /^\d+$/.test(w) || out.includes(w)) continue;
    out.push(w);
    if (out.length === MAX_WORDS) break;
  }
  return out;
}

// Rows whose columns hold any of the words, scored: a word in a heavy column counts more, and more different words
// beat one word many times. The ORs stay inside brackets (src/db.js refuses one outside).
async function matching(db, table, cols, words, extra, limit, newest = "updated_at") {
  const binds = words.map(likeOf);
  const any = words.map((_, i) => cols.map(([c]) => `${c} LIKE ?${i + 2} ESCAPE '\\'`).join(" OR ")).join(" OR ");
  const rows = await db.all(`SELECT * FROM ${table} WHERE tenant_id = ?1${extra} AND (${any}) ORDER BY ${newest} DESC LIMIT 300`, ...binds);
  const scored = rows.map((r) => {
    let hits = 0, weight = 0;
    for (const w of words) {
      const best = Math.max(0, ...cols.map(([c, wt]) => (String(r[c] || "").toLowerCase().includes(w) ? wt : 0)));
      if (best) { hits++; weight += best; }
    }
    return { r, hits, weight };
  });
  return scored.filter((x) => x.hits).sort((a, b) => b.hits - a.hits || b.weight - a.weight).slice(0, limit).map((x) => x.r);
}

async function gather(db, words) {
  const cards = await matching(db, "cards", [["title", 3], ["area", 2], ["ref", 2], ["summary", 1], ["action", 1], ["detail", 1]], words, "", TOP_CARDS);
  for (const c of cards) {
    c.lines = (await db.all("SELECT at, text, actor, agent FROM card_log WHERE tenant_id = ?1 AND card_id = ?2 ORDER BY at DESC, id DESC LIMIT " + LINES, c.id)).reverse();
    c.asks = await db.all("SELECT text FROM asks WHERE tenant_id = ?1 AND card_id = ?2 AND state = 'open'", c.id);
  }
  const known = await matching(db, "knowledge", [["title", 3], ["question", 3], ["topic", 2], ["text", 1]], words, " AND retired_at IS NULL", TOP_KNOWN, "created_at");
  return { cards, known };
}

function context(question, { cards, known }, now, zone) {
  const parts = [`Today is ${dayIn(zone, now)} (${zone}).`, `Question: ${question}`];
  for (const c of cards) {
    const head = [`Card ${c.id.slice(0, 8)}: ${c.title}`, `Lane: ${LANE_NAME[c.lane] || c.lane}`, c.area && `Area: ${c.area}`, c.owner && `Owner: ${c.owner}`,
      c.priority && `Priority: ${c.priority}`, `Last changed: ${c.updated_at}`, c.action && `Next step: ${clip(c.action, 400)}`,
      c.waiting && `Waiting on: ${clip(c.waiting, 300)}`, c.summary && `Summary: ${clip(c.summary, 400)}`, c.detail && `Detail: ${clip(c.detail, 600)}`];
    for (const a of c.asks) head.push(`Open question for the person: ${clip(a.text, 200)}`);
    for (const l of c.lines) head.push(`Log ${l.at} ${l.agent || l.actor}: ${clip(l.text, 500)}`);
    parts.push(head.filter(Boolean).join("\n"));
  }
  for (const k of known) parts.push([`Known (${k.kind}${k.topic ? ", " + k.topic : ""}, ${String(k.created_at || "").slice(0, 10)}):`, clip(k.title || k.question || "", 200), clip(k.text, 600)].filter(Boolean).join(" "));
  return parts.join("\n\n");
}

const SYSTEM = "You answer a business owner's quick status question about their own work, from excerpts of their work board. "
  + "Answer in one to three plain sentences: the direct answer first, then where it stands and what it waits on. "
  + "Use only the excerpts. After each fact, cite its card as [card abcd1234] with the card's 8 character id. "
  + "If the excerpts do not answer the question, say so plainly and name the closest card. "
  + "Lanes: Needs you means waiting on them; Working means an assistant is on it; Ready for release means built and waiting for their approval; "
  + "Ready means not started; Snoozed and Parked mean set aside; Done means finished. "
  + "No headings, no lists, no preamble, no dashes. American spelling.";
const SYSTEM_CRM = " You can also read the CRM, where leads, clients and spec sites live, with the crm tools. Use them when the question "
  + "is about a business, a lead, a client, a proposal, a signed agreement or a spec site, and the board does not answer it. After each fact from the CRM, cite it as "
  + "[crm example.com] with the business's domain, or [crm] when no single business. You only read: never say you changed anything.";

const SYSTEM_SYNCRO = " You can also read Syncro, where clients' support tickets, customers and invoices live, with the syncro tools. "
  + "Use them when the question is about a client's tickets, an issue, or what is billed or unpaid. After each fact from Syncro, cite it as "
  + "[syncro ticket 1234], [syncro invoice 5678] or [syncro customer Name], or [syncro] when no single record. You only read: never say you changed anything.";

const MAX_ROUNDS = 4;
const CRM_RESULT = 8000;
const CRM_TOOLS = [
  { name: "crm_find_firms", description: "Search the CRM for businesses by name, domain, phone or reference number. Returns the matching firms with their domain and stage. Read only.",
    input_schema: { type: "object", properties: { q: { type: "string", description: "A business name, domain, phone or reference" } }, required: ["q"] } },
  { name: "crm_firm", description: "One business's whole CRM record by its domain: stage, owner, contacts, last contact, notes and its spec site. Read only.",
    input_schema: { type: "object", properties: { domain: { type: "string" } }, required: ["domain"] } },
  { name: "crm_proposals", description: "The proposals sent, or with a domain, that business's proposals: services, prices, status, when it was opened and signed. Read only.",
    input_schema: { type: "object", properties: { domain: { type: "string" } } } },
  { name: "crm_agreements", description: "The client agreements (signed orders), or with a domain, that business's agreements: number, status, when it was sent, viewed and signed, who signed, and its totals. Read only.",
    input_schema: { type: "object", properties: { domain: { type: "string" } } } },
  { name: "crm_spec_sites", description: "The spec sites built so far, or with a domain, the spec site built for that business. Read only.",
    input_schema: { type: "object", properties: { domain: { type: "string" } } } },
];

const SYNCRO_TOOLS = [
  { name: "syncro_find_customers", description: "Search Syncro for customers by business name, person, email or phone. Returns each customer's id and name. Read only.",
    input_schema: { type: "object", properties: { q: { type: "string" } }, required: ["q"] } },
  { name: "syncro_customer", description: "One Syncro customer by its id: name, contacts, address and notes. Read only.",
    input_schema: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] } },
  { name: "syncro_tickets", description: "Support tickets in Syncro: by default the open ones (not closed), for one customer when customer_id is given. Set all to true to include closed tickets. Read only.",
    input_schema: { type: "object", properties: { customer_id: { type: "integer" }, all: { type: "boolean" } } } },
  { name: "syncro_ticket", description: "One Syncro ticket by its id (not its number): subject, status, who it is for, dates, and its newest comments. Read only.",
    input_schema: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] } },
  { name: "syncro_invoices", description: "Invoices in Syncro, for one customer when customer_id is given; set unpaid to true for only the unpaid ones. Number, date, total, balance due and whether it is paid. Read only.",
    input_schema: { type: "object", properties: { customer_id: { type: "integer" }, unpaid: { type: "boolean" } } } },
];

const syncroOn = (env) => Boolean(env && env.SYNCRO_ORIGIN && env.SYNCRO_API_TOKEN);

// The one path each Syncro tool may read. An id is a whole number, so nothing else can ride in the path.
function syncroPath(name, input) {
  const v = (k) => String((input && input[k]) ?? "").trim().slice(0, 200);
  const id = (k) => (/^[1-9][0-9]{0,11}$/.test(v(k)) ? v(k) : null);
  const qs = (o) => new URLSearchParams(o).toString();
  if (name === "syncro_find_customers") return v("q") ? "/api/v1/customers?" + qs({ query: v("q") }) : null;
  if (name === "syncro_customer") return id("id") ? "/api/v1/customers/" + id("id") : null;
  if (name === "syncro_ticket") return id("id") ? "/api/v1/tickets/" + id("id") : null;
  if (name === "syncro_tickets" || name === "syncro_invoices") {
    if (v("customer_id") && !id("customer_id")) return null;
    const o = id("customer_id") ? { customer_id: id("customer_id") } : {};
    if (name === "syncro_tickets" && !(input && input.all === true)) o.status = "Not Closed";
    if (name === "syncro_invoices" && input && input.unpaid === true) o.unpaid = "true";
    return (name === "syncro_tickets" ? "/api/v1/tickets" : "/api/v1/invoices") + (Object.keys(o).length ? "?" + qs(o) : "");
  }
  return undefined;
}

const crmOn = (env) => Boolean(env && env.CRM_ORIGIN && env.CRM_ACCESS_CLIENT_ID && env.CRM_ACCESS_CLIENT_SECRET);

// The one path each tool may read. Anything else is not a tool.
function crmPath(name, input) {
  const v = (k) => String((input && input[k]) || "").trim().slice(0, 200);
  const qs = (o) => new URLSearchParams(o).toString();
  if (name === "crm_find_firms") return v("q") ? "/api/admin/outreach?" + qs({ view: "list", q: v("q") }) : null;
  if (name === "crm_firm") return v("domain") ? "/api/admin/outreach?" + qs({ view: "one", domain: v("domain").toLowerCase() }) : null;
  if (name === "crm_proposals") return "/api/admin/proposals" + (v("domain") ? "?" + qs({ domain: v("domain").toLowerCase() }) : "");
  if (name === "crm_agreements") return "/api/admin/agreements" + (v("domain") ? "?" + qs({ domain: v("domain").toLowerCase() }) : "");
  if (name === "crm_spec_sites") return "/api/admin/built-sites" + (v("domain") ? "?" + qs({ domain: v("domain").toLowerCase() }) : "");
  return undefined;
}

// Long strings (a scan payload, a drafted email) are cut so the whole result stays readable.
function trimmed(x, depth = 0) {
  if (typeof x === "string") return x.length > 400 ? x.slice(0, 400) + "\u2026" : x;
  if (Array.isArray(x)) return x.slice(0, 25).map((y) => trimmed(y, depth + 1));
  if (x && typeof x === "object") return depth > 4 ? "\u2026" : Object.fromEntries(Object.entries(x).map(([k, y]) => [k, trimmed(y, depth + 1)]));
  return x;
}

// The proposal list is read whole (P227): the general trim kept 25 of 36 and the answer said the list stopped partway.
// Each row keeps the fields that say where it stands, without the empty ones, and the list gets its own, larger room.
const CRM_LIST_RESULT = 24000;
// The agreements a readonly key may see (P228, the CRM's own allow list, PR 2609).
const AGREEMENT_FIELDS = ["id", "domain", "business_name", "number", "template_title", "order_kind", "status", "status_label",
  "created_at", "sent_at", "viewed_at", "signed_at", "signed_by", "expires_at", "voided_at", "totals", "billing_state"];
const PROPOSAL_FIELDS = ["id", "domain", "business_name", "title", "status", "created_at", "sent_at", "mailed_at", "opened_first",
  "opened_last", "visits", "submitted_at", "replied_by_email_at", "syncro_estimate_id", "unread"];

// A whole list, each row cut to its fields without the empty ones; if it outgrows the room, it says how many were left out.
function wholeList(key, list, fields) {
  const rows = list.map((p) => Object.fromEntries(fields
    .filter((k) => p && p[k] !== null && p[k] !== undefined && p[k] !== "").map((k) => [k, typeof p[k] === "string" ? clip(p[k], 120) : p[k]])));
  let kept = rows;
  let text = JSON.stringify({ [key]: kept });
  while (text.length > CRM_LIST_RESULT && kept.length > 1) {
    kept = kept.slice(0, Math.floor(kept.length * 0.9));
    text = JSON.stringify({ [key]: kept, shown: kept.length, total: rows.length, note: "the first ones as the CRM listed them; the rest were left out for room" });
  }
  return { text, limit: CRM_LIST_RESULT };
}

const CUSTOMER_FIELDS = ["id", "business_name", "firstname", "lastname", "email", "phone", "city", "state"];
const TICKET_FIELDS = ["id", "number", "subject", "status", "problem_type", "priority", "customer_id", "customer_business_then_name",
  "created_at", "updated_at", "due_date", "resolved_at"];
const INVOICE_FIELDS = ["id", "number", "customer_id", "customer_business_then_name", "date", "due_date", "total", "subtotal", "tax",
  "balance_due", "is_paid", "paid"];
const COMMENTS_KEPT = 8;

// One ticket: its own fields, and its newest comments, each cut, so a long thread still fits.
function syncroShaped(name, data) {
  if (!data || typeof data !== "object") return null;
  if (name === "syncro_find_customers" && Array.isArray(data.customers)) return wholeList("customers", data.customers, CUSTOMER_FIELDS);
  if (name === "syncro_tickets" && Array.isArray(data.tickets)) return wholeList("tickets", data.tickets, TICKET_FIELDS);
  if (name === "syncro_invoices" && Array.isArray(data.invoices)) return wholeList("invoices", data.invoices, INVOICE_FIELDS);
  if (name === "syncro_ticket" && data.ticket && typeof data.ticket === "object") {
    const t = data.ticket;
    const own = Object.fromEntries(TICKET_FIELDS.filter((k) => t[k] !== null && t[k] !== undefined && t[k] !== "").map((k) => [k, t[k]]));
    const all = Array.isArray(t.comments) ? t.comments : [];
    const newest = [...all].sort((a, b) => String((b && b.created_at) || "").localeCompare(String((a && a.created_at) || ""))).slice(0, COMMENTS_KEPT)
      .map((c) => ({ at: c && c.created_at, by: c && c.tech, subject: clip(c && c.subject, 120), body: clip(c && c.body, 700) }));
    const out = { ticket: own, comments: newest };
    if (all.length > newest.length) out.note = `the newest ${newest.length} of ${all.length} comments`;
    return { text: JSON.stringify(out), limit: CRM_RESULT };
  }
  return null;
}

function shaped(name, data) {
  if (!data || typeof data !== "object") return null;
  if (name === "crm_agreements") return Array.isArray(data.agreements) ? wholeList("agreements", data.agreements, AGREEMENT_FIELDS) : null;
  if (name !== "crm_proposals") return null;
  // A business's own proposals came with the form's whole price guide, which filled the room first.
  if (data.defaults) { const { defaults, ...rest } = data; return { text: JSON.stringify(trimmed(rest)), limit: CRM_RESULT }; }
  return Array.isArray(data.proposals) ? wholeList("proposals", data.proposals, PROPOSAL_FIELDS) : null;
}

// Each system the chat reads: its tools' prefix, where it is, how it is signed, and how a result is shaped.
const SYSTEMS = {
  crm: { label: "the CRM", origin: (env) => env.CRM_ORIGIN, path: crmPath, shape: shaped,
    headers: (env) => ({ "CF-Access-Client-Id": env.CRM_ACCESS_CLIENT_ID, "CF-Access-Client-Secret": env.CRM_ACCESS_CLIENT_SECRET }) },
  syncro: { label: "Syncro", origin: (env) => env.SYNCRO_ORIGIN, path: syncroPath, shape: syncroShaped,
    headers: (env) => ({ Authorization: "Bearer " + env.SYNCRO_API_TOKEN }) },
};

async function readTool(env, fetchFn, name, input, seen) {
  const key = String(name || "").split("_")[0];
  const sys = Object.hasOwn(SYSTEMS, key) && (key === "crm" ? crmOn(env) : syncroOn(env)) ? SYSTEMS[key] : null;
  const path = sys ? sys.path(name, input) : undefined;
  if (path === undefined) return { is_error: true, content: `no such tool: ${name}` };
  if (path === null) return { is_error: true, content: "say what to look up, by a whole number id where one is asked" };
  const log = seen[key];
  try {
    const r = await fetchFn(sys.origin(env).replace(/\/+$/, "") + path, {
      method: "GET",
      headers: { accept: "application/json", ...sys.headers(env) },
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
    });
    const text = await r.text();
    if (!r.ok) { log.refused.push(name + " " + r.status); return { is_error: true, content: `${sys.label} answered ${r.status}: ${clip(text, 300)}` }; }
    // Access answers a token it does not accept with its sign-in page, not data: that is a refusal, not a read.
    if (!/json/i.test(r.headers.get("content-type") || "")) {
      log.refused.push(name + " " + r.status + " sign-in page");
      return { is_error: true, content: `${sys.label} sent a sign-in page instead of data, so its key was not accepted` };
    }
    log.read.push(name);
    let out;
    let limit = CRM_RESULT;
    try {
      const data = JSON.parse(text);
      const s = sys.shape(name, data);
      if (s) { out = s.text; limit = s.limit; } else out = JSON.stringify(trimmed(data));
    } catch { out = clip(text, CRM_RESULT); }
    return { content: out.length > limit ? out.slice(0, limit) + "\u2026" : out };
  } catch (e) {
    log.refused.push(name + " no answer");
    return { is_error: true, content: `${sys.label} did not answer: ` + ((e && e.message) || e) };
  }
}

async function claudeAnswer(env, text, fetchFn, seen) {
  const key = env && env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const crm = crmOn(env), syncro = syncroOn(env);
  const tools = [...(crm ? CRM_TOOLS : []), ...(syncro ? SYNCRO_TOOLS : [])];
  const messages = [{ role: "user", content: text }];
  try {
    for (let round = 0; round <= MAX_ROUNDS; round++) {
      const r = await fetchFn("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2026-10-21", "anthropic-beta": "server-side-fallback-2026-07-01" },
        body: JSON.stringify({
          model: env.ASK_MODEL || env.WORKLOG_MODEL || "claude-opus-5-5",
          max_tokens: 2000,
          output_config: { effort: "low" },
          fallbacks: "default",
          system: SYSTEM + (crm ? SYSTEM_CRM : "") + (syncro ? SYSTEM_SYNCRO : ""),
          ...(tools.length ? { tools } : {}),
          messages,
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (!r.ok) { console.log("ask the brain failed: " + r.status); return null; }
      const m = await r.json();
      if (m.stop_reason === "refusal") return null;
      const uses = (m.content || []).filter((b) => b.type === "tool_use");
      if (tools.length && m.stop_reason === "tool_use" && uses.length) {
        // The last round may not read again: it has to answer from what it has.
        if (round === MAX_ROUNDS) return null;
        messages.push({ role: "assistant", content: m.content });
        const results = [];
        for (const u of uses) results.push({ type: "tool_result", tool_use_id: u.id, ...(await readTool(env, fetchFn, u.name, u.input, seen)) });
        messages.push({ role: "user", content: results });
        continue;
      }
      const out = (m.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
      if (!out) return null;
      const cited = out.replace(/\[crm\s+([^\]\s]+)\]/gi, "(CRM: $1)").replace(/\[crm\]/gi, "(CRM)")
        .replace(/\[syncro\s+([^\]]+?)\s*\]/gi, "(Syncro: $1)").replace(/\[syncro\]/gi, "(Syncro)");
      return noDashes(cited).slice(0, 1500);
    }
    return null;
  } catch (e) {
    console.log("ask the brain failed: " + ((e && e.message) || e));
    return null;
  }
}

/**
 * The answer to a status question: { answer, answered, sources }. answered is true when Claude wrote it. sources are
 * the closest cards, the ones the answer names first, each { id, title, lane, lane_name, owner }.
 */
export async function askBrain(env, db, question, { fetchFn = fetch, now = Date.now() } = {}) {
  const q = typeof question === "string" ? question.trim() : "";
  if (!q) throw new HttpError(400, "ask a question");
  if (q.length > MAX_Q) throw new HttpError(400, `make the question shorter, at most ${MAX_Q} characters`);
  const words = keywordsOf(q);
  const found = words.length ? await gather(db, words) : { cards: [], known: [] };
  if (!found.cards.length && !found.known.length && !crmOn(env) && !syncroOn(env)) {
    return { answer: "Nothing on the board matches that. Try other words, such as a client, a product or part of a card's title.", answered: false, sources: [] };
  }
  // P224: what came of the CRM, shown under the answer, and a refusal kept where an Engineer's check_in reads it.
  const seen = { crm: { read: [], refused: [] }, syncro: { read: [], refused: [] } };
  const reply = await claudeAnswer(env, context(q, found, now, await zoneOf(db)), fetchFn, seen);
  // A system this install never set up (no address for it) is not mentioned at all; one with an address and no key is.
  const crm = !env.CRM_ORIGIN ? null : { on: crmOn(env), read: [...new Set(seen.crm.read)], refused: [...new Set(seen.crm.refused)] };
  const syncro = !env.SYNCRO_ORIGIN ? null : { on: syncroOn(env), read: [...new Set(seen.syncro.read)], refused: [...new Set(seen.syncro.refused)] };
  if (crm && crm.refused.length) await keepAskRefusal(db, "Ask the Brain: the CRM refused " + crm.refused.join(", "));
  if (syncro && syncro.refused.length) await keepAskRefusal(db, "Ask the Brain: Syncro refused " + syncro.refused.join(", "));
  const named = new Set(reply ? [...reply.matchAll(/\[card ([0-9a-f]{8})\]/gi)].map((m) => m[1].toLowerCase()) : []);
  const sources = found.cards
    .map((c, i) => ({ c, i, named: named.has(c.id.slice(0, 8)) }))
    .sort((a, b) => b.named - a.named || a.i - b.i)
    .map(({ c }) => ({ id: c.id, title: c.title, lane: c.lane, lane_name: LANE_NAME[c.lane] || c.lane, owner: c.owner || null }));
  if (reply) return { answer: reply, answered: true, sources, crm, syncro };
  const why = env && env.ANTHROPIC_API_KEY ? "Claude did not answer just now" : "Claude is not set up to answer yet";
  return { answer: sources.length ? `${why}, so here are the closest cards.` : `${why}. Nothing on the board's cards matches, but what the workspace knows does: open Library to read it.`, answered: false, sources, crm, syncro };
}
