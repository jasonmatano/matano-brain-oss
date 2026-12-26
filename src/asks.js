// Asks: what an assistant needs from a person, one item at a time.
//
// The rule this file exists for: a person answers from the queue without
// opening anything else. So an ask carries everything (the question, what each
// option does, which one is recommended and why, what happens next) and is
// refused if it points somewhere else. Only a person answers. When a card's
// last open ask is answered, the card goes back to whoever holds it, with the
// answers in its log and in the assistants' inbox.
import { remember, recall } from "./knowledge.js";
import { HttpError, PRIORITIES, addNote, bySchedule, getCard, openEvent, closeEvent, requireActor, updateCard } from "./cards.js";
import { PEND_MAX_DAYS, snoozeScheduled } from "./pend.js";
import { dayIn, timeIn, zoneOf } from "./zone.js";
import { cleanMerge, mergePr } from "./merge.js";
import { keepAskRefused } from "./errors.js";
import { HOLD_MINUTES, browserAgent, browserLine, inBrowser, withBrowser } from "./browser.js";

// Who writes on a card when the Brain itself does something, such as merging a release the person approved.
const BRAIN = { name: "Brain", kind: "assistant" };

export const ASK_KINDS = ["decision", "action", "approval"];
const MAX_ASKS = 7;

// Phrases that send the reader somewhere else. Each has cost a person a trip to a log to find out what they were approving.
const ELSEWHERE = [
  [/\bQ\s?\d+\b/i, "a question number"],
  [/\b(see|per|in|from|check|read)\s+(the\s+|this\s+|my\s+)?(card'?s?\s+)?(log|plan|thread|detail|summary|notes?)\b/i, "the log or a plan"],
  [/\b(as|see|the)\s+(discussed|above|below|before|earlier)\b/i, "something said earlier"],
  [/\bthe\s+(questions?|options?|items?)\s+(above|below)\b/i, "something said earlier"],
  [/\b(in|from|see|sent to|over)\s+(the\s+|this\s+|my\s+|our\s+)?(chat|conversation|session|terminal)\b/i, "a chat the person cannot see from here (put the picture on the card with attach_file and list it in files)"],
];
// An ask about a picture shows the picture (P236, card 6b92fe22): "approve the new link preview image" with nothing
// to look at cannot be answered. A container, Docker or disk image is not a picture.
const PICTURE = /\b(?<!(?:docker|container|disk|base|os|vm|system|machine)\s)(images?|pictures?|photos?|photographs?|screenshots?|mock-?ups?|logos?|thumbnails?|banners?|graphics?|artwork|headshots?|flyers?)\b/i;
// Only what the person judges (an approval or a decision): an action may ask them to send a picture, not look at one.
export const aboutPicture = (a) => a.kind !== "action" && PICTURE.test([a.text, a.how, a.then].filter(Boolean).join("\n"));
function standsAlone(value, name) {
  for (const [re, what] of ELSEWHERE) {
    if (re.test(value)) throw new HttpError(400, `${name} points at ${what}. An ask stands on its own: write out what you mean, here.`);
  }
}
function words(v, name, min, max, { required = true } = {}) {
  if (v === undefined || v === null || v === "") { if (required) throw new HttpError(400, `${name} is needed`); return null; }
  if (typeof v !== "string") throw new HttpError(400, `${name} is text`);
  const t = v.trim();
  if (t.length < min) throw new HttpError(400, `${name} is too short to stand on its own (at least ${min} characters)`);
  if (t.length > max) throw new HttpError(400, `${name} is longer than ${max} characters; an ask is short`);
  standsAlone(t, name);
  return t;
}

// Wording that hands the person a choice. A choice put as an action or an approval reaches them with no options and no
// recommendation, so they have to work out the answers themselves. The headline is read more strictly than the steps,
// because a step such as "Choose Continue to summary" is a click, not a choice.
const CHOOSING_TEXT = [
  /^(please\s+)?(choose|pick|decide|specify|select|determine)\b/i,
  /\b(and|then)\s+(specify|decide|choose|pick|select|determine)\b/i,
  /^(please\s+)?(confirm|tell us|let us know|indicate)\s+(whether|which|how many)\b/i,
  /^(how many|which)\b/i,
];
const CHOOSING_STEP = [
  /^(please\s+)?(decide|specify|determine)\b/i,
  /^(please\s+)?(choose|pick|select)\s+(between|whether|which|how many)\b/i,
  /^(please\s+)?(confirm|tell us|let us know|indicate)\s+(whether|which|how many)\b/i,
  /\b(and|then)\s+(tell us|let us know|decide|specify)\b/i,
  /^(choose|pick|select|set)\s+(the|a|your)\s+(\w+\s+)?(price|pricing|size|number|amount|budget|discount|package|tier)\b/i,
];
function oneChoiceEach(out) {
  const steps = String(out.how || "").split("\n").map((l) => l.trim().replace(/^(\d+[.)]|[-*\u2022]|[a-z][.)])\s+/i, "")).filter(Boolean);
  const hit = CHOOSING_TEXT.some((re) => re.test(out.text)) ? out.text : steps.find((l) => CHOOSING_STEP.some((re) => re.test(l)));
  if (hit) throw new HttpError(400, `"${hit.slice(0, 80)}" asks the person to choose. A choice is kind decision: one ask per choice, 2 to 5 options with the recommended one first, and because. Several choices are several asks in one call (up to ${MAX_ASKS}). A value only they know, with nothing to offer as options, is an action whose text says "Reply with ..." (they type it with their answer).\nAs a decision, to fill in and send: {"kind":"decision","text":"<the question>","options":[{"label":"<what you recommend>","means":"<what happens if they pick it>"},{"label":"<the other>","means":"<what happens>"}],"because":"<why the first>","then":${JSON.stringify(out.then)}}`);
}

/** One ask, checked. Throws with the reason it cannot go in front of a person. */
const unfenced = (text) => text.replace(/^\s*```[^\n]*\n[\s\S]*?^\s*```\s*$/gm, "");
/** The opening line of a letter or email: "Hi Dr. Lee," or "a. Dear team,". */
const GREETING = /^(?:[a-z0-9]{1,2}[.)]\s+)?(?:hi|hello|hey|dear|good (?:morning|afternoon|evening))\b.{0,60},$/i;

/**
 * The sentences of one line, split where a sentence ends (P235). A title or an initial ("Dr. Lee", "J. P.") does not end one.
 * Shared in spirit with sentenceSteps in src/board.js, which draws an old one paragraph ask as one step per sentence.
 */
const NOT_END = /(?:\b(?:Dr|Mr|Mrs|Ms|St|No|Inc|Co|Jr|Sr|vs|Esq|etc|e\.g|i\.e)|(?:^|\s)[A-Z])\.$/;
export function sentences(line) {
  const out = []; let from = 0; const re = /[.!?]["')]?\s+(?=["'(]?[A-Z0-9])/g; let m;
  while ((m = re.exec(line))) {
    const end = m.index + m[0].trimEnd().length;
    if (NOT_END.test(line.slice(from, end))) continue;
    out.push(line.slice(from, end).trim()); from = m.index + m[0].length;
  }
  const rest = line.slice(from).trim(); if (rest) out.push(rest);
  return out;
}

// An action the person can only do from some day on ("Call the sample on Tuesday 29 Dec") sat in the queue four days
// early, and the owner had to snooze it by hand (card d0c637c1). The asker says when with not_before; the Brain does
// not guess it, because "Read the post that goes out on 2 January" names a day and can be done now. What the Brain
// does is notice a later day in an action, and refuse it until the asker has said which of the two it is.
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MON_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DAY_RE = new RegExp(`\\b(\\d{4})-(\\d{2})-(\\d{2})\\b|\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MON_RE}(?![a-z])|\\b${MON_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!:)`, "gi");
const DEADLINE = /\b(?:by|before|until|till|due|no later than)\s+(?:(?:end of|the|on)\s+)*(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?,?\s+)?$/i;
/** The first later day an ask's words name, as people write it, or null. A deadline ("by 29 Dec") can be met now. */
export function laterDay(text, today) {
  for (const m of text.matchAll(DAY_RE)) {
    if (DEADLINE.test(text.slice(0, m.index))) continue;
    const mon = m[5] || m[6], dd = +(m[3] || m[4] || m[7]), mm = m[2] ? +m[2] : MON.indexOf(mon.slice(0, 3).toLowerCase()) + 1;
    const on = (y) => `${y}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    // With no year it is the coming one, unless that is most of a year away: "10 December" said on the 26th is past.
    const y = +today.slice(0, 4), next = on(y + 1);
    const day = m[1] ? on(+m[1]) : on(y) >= today || Date.parse(next) - Date.parse(today) > 183 * 86400000 ? on(y) : next;
    if (day > today) return m[0];
  }
  return /\btomorrow\b/i.test(text) && !/\b(?:by|before|until|till)\s+tomorrow\b/i.test(text) ? "tomorrow" : null;
}
const stampAt = (t) => new Date(t).toISOString().slice(0, 19).replace("T", " ");
/** not_before as stored (UTC), or null for now: "now", a day and time on the workspace's clocks, or a time with its zone. */
export function cleanNotBefore(v, zone, now = Date.now()) {
  if (v === undefined || v === null || v === "now") return null;
  const m = typeof v === "string" ? /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/.exec(v.trim()) : null;
  const real = m && new Date(`${m[1]}T00:00:00Z`).toString() !== "Invalid Date" && new Date(`${m[1]}T00:00:00Z`).toISOString().slice(0, 10) === m[1] && +m[2] < 24 && +m[3] < 60;
  if (!real) throw new HttpError(400, `not_before is the first moment the person can do this: "YYYY-MM-DD HH:MM" on this workspace's clocks (${zone}), or "now"`);
  const t = m[4] ? Date.parse(v.trim().replace(" ", "T")) : timeIn(zone, m[1], +m[2], +m[3]);
  if (t <= now) throw new HttpError(400, `not_before has passed already (it is ${stampAt(now)} UTC); leave it out, or pass "now"`);
  if (t > now + PEND_MAX_DAYS * 86400000) throw new HttpError(400, `not_before is at most ${PEND_MAX_DAYS} days ahead`);
  return stampAt(t);
}

export function cleanAsk(input, { repos = [], zone = "UTC", now = Date.now() } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new HttpError(400, "an ask is an object");
  const allowed = ["kind", "text", "then", "how", "options", "because", "files", "merge", "not_before", "browser"];
  const unknown = Object.keys(input).filter((k) => !allowed.includes(k));
  if (unknown.length) throw new HttpError(400, `not an ask field: ${unknown.join(", ")}`);
  if (!ASK_KINDS.includes(input.kind)) throw new HttpError(400, `kind is one of ${ASK_KINDS.join(", ")}`);
  // A release names the pull request it merges, so the Brain can merge it on Approve (P68).
  if (input.merge !== undefined && input.merge !== null && input.kind !== "approval") throw new HttpError(400, "only an approval carries a merge: the person approves the release and the Brain merges it");
  const out = {
    kind: input.kind,
    text: words(input.text, "text", 12, 240),
    then: words(input.then, "then (what happens once this is answered)", 8, 300),
    how: null, options: [], because: null,
  };
  if (input.kind === "decision") {
    if (!Array.isArray(input.options) || input.options.length < 2 || input.options.length > 5) throw new HttpError(400, "a decision gives 2 to 5 options, the recommended one first");
    out.options = input.options.map((o, i) => ({
      label: words(o && o.label, `option ${i + 1} label`, 1, 80),
      means: words(o && o.means, `option ${i + 1} means (what choosing it does)`, 8, 300),
    }));
    if (new Set(out.options.map((o) => o.label.toLowerCase())).size !== out.options.length) throw new HttpError(400, "two options have the same label");
    out.because = words(input.because, "because (why the first option is recommended)", 8, 300);
  } else if (input.kind === "action") {
    out.how = words(input.how, "how (the exact steps, one per line)", 8, 2500);
    // A line that opens "a. " or "b) " is a part of the step above it, not a step of its own.
    // A message between lines of three backticks is one block, shown with a Copy button: it counts as one line.
    const lines = out.how.replace(/^\s*```[^\n]*\n[\s\S]*?^\s*```\s*$/gm, "a. (block)").split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.filter((l) => !/^[a-z][.)]\s+/.test(l)).length > 8) throw new HttpError(400, "how has more than 8 steps; split it into two asks, or put the parts of one step under it on lines that start a. b. c.");
    if (lines.length > 30) throw new HttpError(400, "how has more than 30 lines; split it into two asks");
    // Steps written as one paragraph reach the person as one long step with one Done box (P235, ask b179395c).
    if (lines.length === 1 && sentences(lines[0]).length >= 3) throw new HttpError(400, "how is one paragraph; write one step per line, numbered 1. 2. 3., so the person gets a list to tick off. Here it is that way, to send if it reads right:\n" + sentences(lines[0]).map((s, i) => `${i + 1}. ${s}`).join("\n"));
  } else {
    out.how = words(input.how, "how (exactly what is being approved, with any cost or effect)", 12, 600);
  }
  // A message the person sends is one block they copy whole (P89): a greeting line outside a block means it was spread over lines.
  if (out.how && unfenced(out.how).split("\n").some((l) => GREETING.test(l.trim()))) {
    throw new HttpError(400, "how holds a message to send spread over lines; put the whole message between lines of three backticks, so it shows as one block with a Copy button");
  }
  if (input.kind !== "decision" && (input.options !== undefined || input.because !== undefined)) throw new HttpError(400, "only a decision has options");
  if (input.kind !== "decision") oneChoiceEach(out);
  if (input.files !== undefined && (!Array.isArray(input.files) || input.files.length > 6 || input.files.some((f) => typeof f !== "string"))) throw new HttpError(400, "files is a list of at most 6 file ids on this card");
  out.files = input.files || [];
  if (!out.files.length && aboutPicture(out)) throw new HttpError(400, "this ask is about a picture but shows none; put the picture on this card with attach_file and pass its id in files, so the person sees what they are answering");
  out.merge = input.merge === undefined || input.merge === null ? null : cleanMerge(input.merge, repos);
  out.not_before = cleanNotBefore(input.not_before, zone, now);
  if (input.browser !== undefined && input.browser !== null) {
    if (typeof input.browser !== "boolean" || input.kind !== "action") throw new HttpError(400, "browser is true or false, on an action: whether its steps are done in a website, so the browser session does what it can first");
    out.browser = input.browser;
  }
  const later = input.kind === "action" && (input.not_before === undefined || input.not_before === null) ? laterDay(out.text, dayIn(zone, now)) : null;
  if (later) throw new HttpError(400, `text names a later day (${later}). If the person can only do it then, pass not_before with the first moment they can ("YYYY-MM-DD HH:MM", ${zone}): it stays out of their queue until that time. If they can do it already, pass not_before: "now"`);
  return out;
}

const shapeAsk = (r) => ({
  id: r.id, card_id: r.card_id, kind: r.kind, text: r.text, then: r.then_what, how: r.how || null,
  options: (() => { try { return JSON.parse(r.options_json || "[]"); } catch { return []; } })(), because: r.because || null,
  files: (() => { try { return JSON.parse(r.files_json || "[]"); } catch { return []; } })(),
  merge: (() => { try { return r.merge_json ? JSON.parse(r.merge_json) : null; } catch { return null; } })(),
  state: r.state, answer: r.answer || null, note: r.note || null, asked_by: r.asked_by, asked_by_agent: r.agent || null, asked_at: r.asked_at,
  answered_by: r.answered_by || null, answered_at: r.answered_at || null, edited_at: r.edited_at || null, not_before: r.not_before || null, browser_agent: r.browser_agent || null, browser_until: r.browser_until || null, thread: threadOf(r),
});
const threadOf = (r) => { try { return JSON.parse(r.thread_json || "[]"); } catch { return []; } };
// How many asks may wait on one card. One card once carried 415: nobody can tell which of those to follow.
const MAX_OPEN = 7;
const THREAD_KEPT = 8, THREAD_WORDS = 600;

// Whether a person's line on the card is about this ask: a "Sent back" line quotes the ask's text, a "Question on
// step" line quotes a line of its steps. A line from before the ask was last corrected is about the older version.
const bare = (t) => t.trim().replace(/^(?:\d+|[a-z])[.)]\s+/, "");
function about(a, l) {
  if (a.edited_at ? l.at <= a.edited_at : l.at < a.asked_at) return false;
  if (l.text.startsWith("Sent back:")) return l.text.includes(`'${a.text}'`) || l.text.includes(`"${a.text}"`);
  if (!l.text.startsWith("Question on step ")) return false;
  const step = bare(l.text.split("\n")[0].replace(/^Question on step \d+ of \d+: /, ""));
  const hows = String(a.how || "").split("\n"), shown = hows.length === 1 && sentences(hows[0]).length >= 3 ? sentences(hows[0]) : hows;
  return !!step && shown.some((h) => bare(h) === step);
}
/** What the person said, without the quoted ask in front of it. */
function saidIn(a, text) {
  const why = /^Sent back: (?:redirected from [^\n]*?\. )?(Not like this|Question|Unclear steps|Still broken)\. About /.exec(text);
  // One reply about several asks: the words come first, then a line for each ask (board.js replyLine).
  const many = text.indexOf("\nAbout '");
  if (many > 0 && text.startsWith("Sent back: ") && !text.startsWith("Sent back: About '")) return text.slice(11, many).slice(0, THREAD_WORDS);
  const cut = [`'${a.text}': `, `"${a.text}": `].map((q) => { const i = text.indexOf(q); return i < 0 ? -1 : i + q.length; }).find((i) => i > 0);
  return `${why ? `${why[1]}: ` : ""}${cut ? text.slice(cut) : text}`.slice(0, THREAD_WORDS);
}

/** How long an ask the person sent back stays with the card's owner before it comes back to them (P93). */
export const SENT_BACK_HOURS = 12;
// What the person said about this ask that its owner has not given back yet, oldest first. Giving it back is correcting
// the ask (about() then ignores the older lines) or moving the card to Needs you by hand (returnAsks). The card's lane
// alone says nothing: its other asks keep it in Needs you (card 27f553b8).
const unreturned = (a, lines, returned) => lines.filter((l) => l.card_id === a.card_id && l.id > (returned.get(a.id) || 0) && about(a, l)).sort((x, y) => x.id - y.id);
const sentBackCutoff = () => new Date(Date.now() - SENT_BACK_HOURS * 3600000).toISOString().slice(0, 19).replace("T", " ");
const SAID_LINES = "SELECT id, card_id, at, text FROM card_log WHERE tenant_id = ?1 AND kind = 'instruction' AND actor_kind = 'person' AND (text LIKE 'Sent back:%' OR text LIKE 'Question on step %')";

/** A card's open asks: those in front of the person, those they sent back that are still with the card's owner, and those the browser session has first. */
export async function splitAsks(db, cardId) {
  const open = await cardAsks(db, cardId, "open"); if (!open.length) return { mine: [], away: [], browser: [] };
  const lines = await db.all(`${SAID_LINES} AND card_id = ?2`, cardId);
  const returned = new Map((await db.all("SELECT id, returned_log FROM asks WHERE tenant_id = ?1 AND card_id = ?2 AND state = 'open'", cardId)).map((x) => [x.id, x.returned_log]));
  const mine = [], away = [], browser = [], cutoff = sentBackCutoff();
  for (const a of open) {
    if (withBrowser(a)) { browser.push(a); continue; }
    const last = unreturned(a, lines, returned).pop();
    if (last && last.at >= cutoff) away.push({ id: a.id, text: a.text, said: saidIn(a, last.text) }); else mine.push(a);
  }
  return { mine, away, browser };
}
/** A card's next step while it has open asks: the asks, then what the person sent back, which only its owner can answer. */
const nextStep = ({ mine, away, browser = [] }) => {
  const back = away.map((a) => `Sent back by the person, for the card's owner to answer: "${a.said.slice(0, 200)}" (ask ${a.id.slice(0, 8)}: ${a.text.slice(0, 80)})`).join("\n").slice(0, 1000);
  const web = browser.map((a) => `${a.browser_agent} does the browser steps first: "${a.text.slice(0, 120)}" (ask ${a.id.slice(0, 8)})`).join("\n").slice(0, 600);
  return [mine.map((a) => a.text).join("\n").slice(0, back || web ? 990 : 2000), back, web].filter(Boolean).join("\n").slice(0, 2000);
};

// Two asks are from the same asker when the actor matches and, where both name their agent, the agent does too:
// several agents can share one actor.
const sameAgent = (a, who) => !a.asked_by_agent || !who.agent || a.asked_by_agent === who.agent;

/** Put asks in front of a person. The card moves to Needs you and its next step becomes the asks themselves. */
export async function askPerson(db, actor, cardId, asks, { replaces = [], repos = [], reply = null } = {}) {
  const who = requireActor(actor);
  if (!Array.isArray(asks) || !asks.length || asks.length > MAX_ASKS) throw new HttpError(400, `asks: a list of 1 to ${MAX_ASKS}`);
  const clean = [], zone = await zoneOf(db);
  for (const [i, a] of asks.entries()) {
    try { clean.push(cleanAsk(a, { repos, zone })); } catch (e) { if (e instanceof HttpError) await keepAskRefused(db, e.message); throw new HttpError(e.status || 400, `ask ${i + 1}: ${e.message}`); }
  }
  const card = await getCard(db, cardId);
  // The person put this card aside until a time. Asking now would put it back in front of them early.
  if (card.lane === "pending" && !bySchedule(card)) throw new HttpError(409, `${card.pend_by || "The person"} pended this card until ${card.pend_until} UTC. It comes back to you by itself then; ask then, and keep working on anything that does not need them.`);
  // The pictures an ask is about must already be on this card, so the person sees them with it.
  for (const [i, a] of clean.entries()) {
    for (const f of a.files) {
      if (!(await db.first("SELECT id FROM files WHERE tenant_id = ?1 AND id = ?2 AND card_id = ?3 AND removed_at IS NULL", f, card.id))) throw new HttpError(400, `ask ${i + 1}: file ${f} is not on this card; put it there with attach_file first`);
    }
  }
  // A corrected ask takes the place of the one it corrects, so the person never sees both.
  if (!Array.isArray(replaces) || replaces.some((x) => typeof x !== "string")) throw new HttpError(400, "replaces: a list of ask ids");
  const before = await cardAsks(db, card.id, "open");
  for (const id of replaces) if (!before.some((a) => a.id === id)) throw new HttpError(400, `replaces: ${id} is not an open ask on this card`);
  if (reply !== null && (typeof reply !== "string" || reply.trim().length > THREAD_WORDS)) throw new HttpError(400, `reply is text of at most ${THREAD_WORDS} characters: what you changed, or the answer to the question`);
  // A second try at the same thing. When the person has written on the card since this assistant's
  // earlier asks of the same kind went up, those asks are what the person was answering ("it failed"),
  // and the new ones are the corrected version. The old ones are withdrawn so the person sees one set,
  // even from an assistant whose connector has no replaces.
  const said = await db.first("SELECT MAX(at) AS at FROM card_log WHERE tenant_id = ?1 AND card_id = ?2 AND actor_kind = 'person' AND kind = 'instruction'", card.id);
  const kinds = new Set(clean.map((a) => a.kind));
  const stale = said && said.at ? before.filter((a) => !replaces.includes(a.id) && a.asked_by === who.name && sameAgent(a, who) && kinds.has(a.kind) && (a.edited_at || a.asked_at) <= said.at) : [];
  const going = [...replaces, ...stale.map((a) => a.id)];
  const waiting = before.length - new Set(going).size + clean.length;
  if (who.kind === "assistant" && who.name !== BRAIN.name && waiting > MAX_OPEN) throw new HttpError(409, `that would leave ${waiting} asks open on this card, and ${MAX_OPEN} is the most a person can follow. Correct an open one (its id in replaces), withdraw what is no longer needed, or put separate pieces of work on cards of their own`);
  // One ask correcting another changes it in place: it keeps its id, its link and the steps already marked done, and
  // what the person said about it stays under it. Several at once are withdrawn and asked again, as before.
  const target = clean.length === 1 && going.length ? before.find((a) => a.id === (replaces.length ? replaces[0] : going[going.length - 1])) : null;
  for (const id of new Set(going)) if (!target || id !== target.id) await withdrawAsk(db, actor, id, { quiet: true });
  // Steps in a website go to the browser session first (src/browser.js). A correction is not held again: it keeps the
  // time the ask it corrects had. The browser session's own correction is what is left, so it goes to the person now,
  // and the answer still goes to the agent that asked first.
  const from = before.filter((a) => going.includes(a.id)), done = who.agent ? from.find((a) => a.browser_agent === who.agent) : null;
  const asker = done ? { name: done.asked_by, agent: done.asked_by_agent } : { name: who.name, agent: who.agent };
  const kept = done ? null : from.filter((a) => a.browser_until).sort((x, y) => (x.browser_until < y.browser_until ? 1 : -1))[0];
  const web = !going.length && who.kind === "assistant" && who.name !== BRAIN.name && clean.some(inBrowser) ? await browserAgent(db) : null;
  const until = stampAt(Date.now() + HOLD_MINUTES * 60000);
  const hold = (a) => (done ? [who.agent, null] : kept && inBrowser(a) ? [kept.browser_agent, kept.browser_until] : web && web !== who.agent && inBrowser(a) ? [web, until] : [null, null]);
  const ev = await openEvent(db, { cardId: card.id, actor: who, kind: "ask", changes: { asks: clean.map((a) => a.text), ...(target ? { corrects: { id: target.id, text: target.text, how: target.how, options: target.options, then: target.then } } : {}) } });
  const ids = [];
  if (target) {
    const a = clean[0], lines = await db.all("SELECT at, text FROM card_log WHERE tenant_id = ?1 AND card_id = ?2 AND kind = 'instruction' AND actor_kind = 'person' AND at >= ?3 ORDER BY at, id", card.id, target.asked_at);
    const now = new Date().toISOString().slice(0, 19).replace("T", " ");
    const thread = [...target.thread, ...lines.filter((l) => about(target, l)).map((l) => ({ from: "person", at: l.at, text: saidIn(target, l.text) })),
      ...(reply && reply.trim() ? [{ from: who.agent || who.name, at: now, text: reply.trim() }] : [])].slice(-THREAD_KEPT);
    const r = await db.run("UPDATE asks SET kind = ?2, text = ?3, then_what = ?4, how = ?5, options_json = ?6, because = ?7, asked_by = ?8, files_json = ?9, merge_json = ?10, agent = ?11, thread_json = ?12, not_before = ?14, browser_agent = ?15, browser_until = ?16, edited_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE tenant_id = ?1 AND id = ?13 AND state = 'open'",
      a.kind, a.text, a.then, a.how, JSON.stringify(a.options), a.because, asker.name, a.files.length ? JSON.stringify(a.files) : null, a.merge ? JSON.stringify(a.merge) : null, asker.agent, JSON.stringify(thread), target.id, a.not_before, ...hold(a));
    if (!r.meta || r.meta.changes !== 1) { await closeEvent(db, ev, "refused", "already answered"); throw new HttpError(409, "the person answered that ask while you were correcting it: read their answer on the card"); }
    ids.push(target.id);
  } else for (const a of clean) {
    const id = crypto.randomUUID(); ids.push(id);
    await db.run("INSERT INTO asks (tenant_id, id, card_id, kind, text, then_what, how, options_json, because, asked_by, files_json, merge_json, agent, not_before, browser_agent, browser_until) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
      id, card.id, a.kind, a.text, a.then, a.how, JSON.stringify(a.options), a.because, asker.name, a.files.length ? JSON.stringify(a.files) : null, a.merge ? JSON.stringify(a.merge) : null, asker.agent, a.not_before, ...hold(a));
  }
  await closeEvent(db, ev, "done");
  const split = await splitAsks(db, card.id), open = split.mine;
  // With everything on the card still with the browser session, nothing waits on the person: the card stays in work.
  const working = !open.length && split.browser.length > 0;
  await updateCard(db, actor, card.id, card.version, { lane: working ? (card.owner ? "progress" : "queued") : "needs", action: nextStep(split) }, { keepAway: true });
  // The line goes on last, so the browser session never reads it before the card says so.
  if (web) for (const a of split.browser.filter((x) => ids.includes(x.id))) await addNote(db, BRAIN, card.id, browserLine({ ...a, asker: asker.agent }, a.id), { to: web });
  const snoozed = await snoozeScheduled(db, card.id);
  // What is already known that looks related, so an assistant that asked something already answered can withdraw it.
  const related = [];
  for (const a of clean.filter((x) => x.kind === "decision")) {
    const key = a.text.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 4).slice(0, 3).join(" ");
    if (key) for (const k of await recall(db, { q: key, limit: 3 })) if (!related.some((r) => r.id === k.id)) related.push(k);
  }
  const others = open.filter((a) => !ids.includes(a.id));
  const gone = stale.filter((a) => !target || a.id !== target.id);
  const superseded = gone.length ? { superseded: gone.map((a) => ({ id: a.id, text: a.text })), superseded_note: "These earlier asks of yours were withdrawn: the person wrote on the card after them, so the new asks take their place. If one of them still stands, ask it again." } : {};
  return { card_id: card.id, asks: [...open, ...split.browser].filter((a) => ids.includes(a.id)), ...superseded,
    ...(split.browser.length ? { browser_first: split.browser.map((a) => ({ id: a.id, agent: a.browser_agent, until: a.browser_until })), browser_first_note: "These steps are done in a website, so the browser session does what it can first and the person gets what is left. They reach the person as written at the time in until (UTC) if it has not finished. The answer comes to you as always; keep working on the rest. If only the person can do them, correct the ask with browser: false." } : {}),
    ...(snoozed ? { snoozed_until: snoozed, snoozed_note: "Everything asked on this card is for later, so the card is snoozed until then (UTC) and comes back by itself. You can still work on it." } : {}),
    ...(target ? { corrected: { id: target.id, was: target.text }, corrected_note: "This open ask was changed in place and keeps its id." } : {}),
    ...(others.length ? { still_open: others.map((a) => ({ id: a.id, text: a.text })), still_open_note: "The person sees these too. If a new ask corrects one of them, withdraw it now with withdraw_ask, or they will not know which to follow." } : {}),
    ...(split.away.length ? { sent_back: split.away, sent_back_note: "The person sent these back and is waiting for you. They are off the person's list until you answer: do what they said, then correct each with ask_person (its id in replaces, your answer in reply), or withdraw it." } : {}),
    ...(related.length ? { already_known: related, note: "These may already answer what you asked. If one does, withdraw the ask and use the answer." } : {}) };
}

export async function cardAsks(db, cardId, state) {
  const rows = state
    ? await db.all("SELECT * FROM asks WHERE tenant_id = ?1 AND card_id = ?2 AND state = ?3 ORDER BY asked_at, rowid", cardId, state)
    : await db.all("SELECT * FROM asks WHERE tenant_id = ?1 AND card_id = ?2 ORDER BY asked_at, rowid", cardId);
  return rows.map(shapeAsk);
}

/** A card with what is being asked of a person on it. */
export async function getCardWithAsks(db, id) {
  const card = await getCard(db, id);
  return { ...card, asks: await cardAsks(db, card.id) };
}

/** Every open ask, most urgent card first, with enough of its card to show beside it. */
/** One ask by its id, or by the start of it as people quote it ("ask 1a2b3c4d"), with its card (P105). */
export async function findAsk(db, id) {
  const s = String(id || "").trim();
  const exact = await db.first("SELECT id, card_id, state FROM asks WHERE tenant_id = ?1 AND id = ?2", s);
  if (exact) return exact;
  if (!/^[0-9a-f]{6,35}$/i.test(s)) throw new HttpError(404, "no such ask");
  const rows = await db.all("SELECT id, card_id, state FROM asks WHERE tenant_id = ?1 AND id LIKE ?2 LIMIT 3", `${s.toLowerCase()}%`);
  if (rows.length > 1) throw new HttpError(409, `more than one ask starts with ${s}; use the full id`);
  if (!rows.length) throw new HttpError(404, "no such ask");
  return rows[0];
}

// How a person's "step done" line reads (board.js doneLine): "Done: step 2 of 6 (ask 1a2b3c4d): <step>", then
// "\nResult: <words>" if any. P238 (the owner, 16 Dec, card c692cc17): a card held 52 site reviews whose last step had the
// same words, and a result typed on one site showed on every other one and went out with the next answer. So a Done
// line names its ask, and counts only for that ask. A line from before P238 names none: it counts only when its card
// has a single open action ask, so it can belong to no other.
const DONE_STEP = "Done: step ", DONE_RESULT = "\nResult: ";
const DONE_TAG = /^Done: step \d+ of \d+ \(ask ([0-9a-f]{8})\): /;
/** Whether a person's Done line counts for this ask (askId null: for the card's own steps, outside any ask). */
export function doneFor(text, askId, openActions) {
  const m = DONE_TAG.exec(text);
  if (m) return !!askId && askId.slice(0, 8) === m[1];
  return !askId || openActions <= 1;
}
export async function listAsks(db) {
  const raw = await db.all("SELECT * FROM asks WHERE tenant_id = ?1 AND state = 'open' ORDER BY asked_at, rowid"), asks = raw.map(shapeAsk);
  const returned = new Map(raw.map((x) => [x.id, x.returned_log]));
  // An ask the person sent back, or asked a question about, is with the card's owner until the owner gives it back
  // (unreturned), so that ask leaves the person's list meanwhile. Only that ask: the card's other asks stay (P92). A
  // "Sent back" line quotes the ask's text; a "Question on step" line quotes a line of its steps.
  const rows = await db.all("SELECT id, title, priority, owner, area, due, lane,"
    // A card parked until a later day keeps its asks off the person's list until that day (P71).
    // A card the person pended keeps its asks off the list until it comes back (src/pend.js).
    + " (lane = 'pending' OR (lane = 'parked' AND review_on IS NOT NULL AND review_on > date('now'))) AS held FROM cards WHERE tenant_id = ?1 AND id IN (SELECT card_id FROM asks WHERE tenant_id = ?1 AND state = 'open')");
  const lines = await db.all(SAID_LINES
    + " AND card_id IN (SELECT card_id FROM asks WHERE tenant_id = ?1 AND state = 'open')");
  // What was said about each ask since it was last corrected, and the newest line an assistant wrote on the card after
  // that: an answer given on the card reaches the person under the ask, not only in the log.
  const saidOf = new Map(asks.map((a) => [a.id, lines.filter((l) => l.card_id === a.card_id && about(a, l)).sort((x, y) => x.id - y.id)]));
  const spoken = [...new Set(asks.filter((a) => saidOf.get(a.id).length).map((a) => a.card_id))].slice(0, 50);
  const first = Math.min(...[...saidOf.values()].flat().map((l) => l.id));
  const notes = spoken.length ? await db.all("SELECT id, card_id, at, text FROM card_log WHERE tenant_id = ?1 AND id > ?2 AND actor_kind = 'assistant' AND kind = 'note' AND actor <> ?3 AND card_id IN (" + spoken.map((_, i) => `?${i + 4}`).join(", ") + ") ORDER BY id", first, BRAIN.name, ...spoken) : [];
  const threadWith = (a) => {
    const said = saidOf.get(a.id); if (!said.length) return a.thread;
    const last = said[said.length - 1], reply = notes.filter((n) => n.card_id === a.card_id && n.id > last.id).pop();
    return [...a.thread, ...said.map((l) => ({ from: "person", at: l.at, text: saidIn(a, l.text) })),
      ...(reply ? [{ from: a.asked_by_agent || (by.get(a.card_id) || {}).owner || "the assistant", at: reply.at, text: reply.text.slice(0, THREAD_WORDS) }] : [])].slice(-THREAD_KEPT);
  };
  // The newest line that took this ask back to its owner, who has not given it back.
  const sentBack = (a) => (unreturned(a, saidOf.get(a.id), returned).pop() || {}).at || null;
  // It stays with the owner for SENT_BACK_HOURS at most (P93). After that it comes back to the person, marked, so a
  // send back the owner never answers cannot leave a question nobody sees.
  const cutoff = sentBackCutoff();
  const isAway = (a) => { const at = sentBack(a); return !!at && at >= cutoff; };
  const by = new Map(rows.filter((r) => !r.held).map(({ lane, held, ...c }) => [c.id, c]));
  const rank = (a) => PRIORITIES.indexOf((by.get(a.card_id) || {}).priority || "normal");
  // The pictures an ask is about travel with it, so the queue can show them without opening the card.
  const pics = new Map((await db.all("SELECT id, name, type, size FROM files WHERE tenant_id = ?1 AND removed_at IS NULL AND id IN (SELECT value FROM asks, json_each(asks.files_json) WHERE asks.tenant_id = ?1 AND asks.state = 'open')"))
    .map((f) => [f.id, { ...f, url: `/api/files/${encodeURIComponent(f.id)}` }]));
  // P232 (card 7fd9284b): the steps of an action ask the person marked done since it was asked, each with its result,
  // newest line winning, as the card page reads them (board.js doneSteps). The queue draws from these instead of
  // reading every card's whole log, which made /queue take over a minute to load.
  // An ask about a picture from before P236 may carry none: it shows the pictures an assistant put on its card,
  // marked as not picked by the asker. The person's own uploads are left out: they are not what was asked about.
  const cardPics = new Map();
  if (asks.some((a) => !a.files.length && aboutPicture(a))) for (const f of await db.all("SELECT id, card_id, name, type, size FROM files WHERE tenant_id = ?1 AND removed_at IS NULL AND uploaded_by_kind = 'assistant' AND type LIKE 'image/%'"
    + " AND card_id IN (SELECT card_id FROM asks WHERE tenant_id = ?1 AND state = 'open' AND files_json IS NULL) ORDER BY created_at DESC, rowid DESC")) {
    const list = cardPics.get(f.card_id) || []; if (list.length < 6) list.push({ id: f.id, name: f.name, type: f.type, size: f.size, url: `/api/files/${encodeURIComponent(f.id)}` }); cardPics.set(f.card_id, list);
  }
  const fileList = (a) => {
    const picked = a.files.map((id) => pics.get(id)).filter(Boolean);
    if (picked.length || a.files.length || !aboutPicture(a) || !cardPics.has(a.card_id)) return { file_list: picked };
    return { file_list: cardPics.get(a.card_id), files_guessed: true };
  };
  const doneRows = await db.all("SELECT card_id, at, text FROM card_log WHERE tenant_id = ?1 AND actor_kind = 'person' AND text LIKE 'Done: step %'"
    + " AND card_id IN (SELECT card_id FROM asks WHERE tenant_id = ?1 AND state = 'open' AND kind = 'action') ORDER BY at, id");
  const actionsOn = new Map();
  for (const a of asks) if (a.kind === "action") actionsOn.set(a.card_id, (actionsOn.get(a.card_id) || 0) + 1);
  const doneSteps = (a) => {
    if (a.kind !== "action") return undefined;
    const out = new Map();
    for (const l of doneRows) {
      if (l.card_id !== a.card_id || (l.at || "") < (a.asked_at || "")) continue;
      if (!doneFor(l.text, a.id, actionsOn.get(a.card_id))) continue;
      const at = l.text.indexOf(": ", DONE_STEP.length); if (at < 0) continue;
      const rest = l.text.slice(at + 2), cut = rest.indexOf(DONE_RESULT);
      out.set(cut < 0 ? rest : rest.slice(0, cut), cut < 0 ? "" : rest.slice(cut + DONE_RESULT.length));
    }
    return [...out];
  };
  const nowAt = stampAt(Date.now());
  return asks.filter((a) => by.has(a.card_id) && !isAway(a) && !(a.not_before > nowAt) && !withBrowser(a)).map((a) => ({ ...a, thread: threadWith(a), ...(sentBack(a) ? { sent_back_at: sentBack(a) } : {}), ...(a.kind === "action" ? { done_steps: doneSteps(a) } : {}), card: by.get(a.card_id), ...fileList(a) })).sort((a, b) => rank(a) - rank(b) || (a.asked_at < b.asked_at ? -1 : a.asked_at > b.asked_at ? 1 : 0));
}

// An option that says "not these" ("Changes", "Different tips"): picked with no words, the asker knows a change is
// wanted but not which. All 8 such answers to December 2026 came with no text, so now it needs some.
export const CHANGE = /^(?:changes?(?! nothing)|different|something else|other|neither|none of)\b/i;

/**
 * A person answers. A decision takes `choice` (the option's place, from 0), an
 * approval takes `approve` (true or false), an action takes `done: true`. A
 * note can go with any, and is needed with an option such as "Changes". `rule` is
 * text to keep as a rule every assistant reads. The answer is written on the card as an instruction,
 * so it reaches the assistants' inbox, and once nothing is open on the card it
 * goes back to its owner in Working, or to Ready when nobody holds it.
 */
export async function answerAsk(db, actor, id, input, { merge: gh = null } = {}) {
  const who = requireActor(actor);
  if (who.kind !== "person") throw new HttpError(403, "only a person answers an ask");
  const row = await db.first("SELECT * FROM asks WHERE tenant_id = ?1 AND id = ?2", String(id || ""));
  if (!row) throw new HttpError(404, "no such ask");
  if (row.state !== "open") throw new HttpError(409, `this was already ${row.state}`);
  const ask = shapeAsk(row), b = input && typeof input === "object" ? input : {};
  // A corrected ask keeps its id, so an answer says which version was on the screen. Without this, Approve on a page
  // opened before the correction would approve words the person never saw.
  if (row.edited_at && b.seen !== row.edited_at) throw new HttpError(409, "this was corrected after you opened it, so nothing was answered. Read the new version, then answer");
  let answer;
  if (ask.kind === "decision") {
    if (!Number.isInteger(b.choice) || !ask.options[b.choice]) throw new HttpError(400, "choice is the place of one of the options, from 0");
    answer = ask.options[b.choice].label;
  } else if (ask.kind === "approval") {
    if (typeof b.approve !== "boolean") throw new HttpError(400, "approve is true or false");
    answer = b.approve ? "Approved" : "Declined";
  } else {
    // P238: a review ends with Approve, so an action can be answered approve: true, and its answer reads Approved.
    // P242 (card 825f425b): a review can be denied too, with the person's step notes and comment as the reason.
    const denied = b.approve === false && REVIEW.test(`${ask.text}\n${ask.how || ""}`);
    if (b.done !== true && b.approve !== true && !denied) throw new HttpError(400, b.approve === false ? "only a review (Approve or Send back) can be denied; send done: true, or send it back" : "send done: true when it is done");
    answer = b.approve === true ? "Approved" : denied ? "Denied" : "Done";
  }
  const note = b.note === undefined || b.note === null || b.note === "" ? null : String(b.note).trim().slice(0, 1000) || null;
  if (ask.kind === "decision" && !note && CHANGE.test(answer)) throw new HttpError(400, `"${answer}" needs a few words: write what to change in the comment box`);
  // Checked before anything is saved, so a rule that cannot be kept never leaves an answer half done.
  const rule = b.rule === undefined || b.rule === null || b.rule === "" ? null : String(b.rule).trim();
  if (rule !== null && (rule.length < 8 || rule.length > 1200)) throw new HttpError(400, "a rule is 8 to 1200 characters: write it so it makes sense on its own");
  // Every no says why (the owner, 26 Dec 2026, card 40cee079): without the reason the asker cannot fix it and ask again.
  const no = answer === "Denied" || answer === "Declined";
  if (no && !note) throw new HttpError(400, "a denial needs a reason: write what has to change in the comment box");
  const ev = await openEvent(db, { cardId: ask.card_id, actor: who, kind: "ask", changes: { ask: ask.text, answer, note } });
  const r = await db.run("UPDATE asks SET state = 'answered', answer = ?2, note = ?3, answered_by = ?4, answered_at = datetime('now') WHERE tenant_id = ?1 AND id = ?5 AND state = 'open' AND COALESCE(edited_at, '') = ?6",
    answer, note, who.name, ask.id, row.edited_at || "");
  if (!r.meta || r.meta.changes !== 1) { await closeEvent(db, ev, "refused", "already answered or corrected"); throw new HttpError(409, "this was already answered, or corrected just now: look at it again"); }
  await closeEvent(db, ev, "done");
  // The answer is for the agent that asked, when it said which one it is: on a card somebody else holds, the owner
  // would otherwise get it and the asker never hear. With no agent known it is for the card's owner, as before.
  await addNote(db, actor, ask.card_id, `${ask.text}\nAnswer: ${answer}.${note ? ` ${note}` : ""}`, { kind: "instruction", repeat: true, to: row.agent || null });
  // A decision is worth keeping: the next assistant with the same question finds the answer instead of asking again.
  if (ask.kind === "decision") {
    const chosen = ask.options[b.choice];
    await remember(db, actor, { kind: "answer", question: ask.text, text: `${chosen.label}. ${chosen.means}${note ? ` Note: ${note}` : ""}`.slice(0, 1200) }, { card_id: ask.card_id, ask_id: ask.id });
  }
  if (rule) await remember(db, actor, { kind: "rule", question: ask.text.slice(0, 400), text: rule }, { card_id: ask.card_id, ask_id: ask.id });
  // An approved release is merged here, by the Brain, at the commit the person approved (P68). The approval stands
  // either way; when the merge cannot happen the card goes back with the reason, and nothing is merged.
  let merged = null, said = no ? "Denied, so do not go ahead with it. Fix what the reason says, then ask again with ask_person. If it is not needed any more, say so on this card." : "";
  if (ask.merge && b.approve === true) {
    const m = ask.merge, name = `${m.repo} pull request ${m.pr}`;
    const mev = await openEvent(db, { cardId: ask.card_id, actor: BRAIN, kind: "ask", changes: { merge: name, sha: m.sha, approved_by: who.name } });
    const r = await mergePr(m, gh || {});
    if (r.ok) {
      await closeEvent(db, mev, "done");
      merged = { repo: m.repo, pr: m.pr, sha: r.sha };
      await addNote(db, BRAIN, ask.card_id, `The Brain merged ${name} at ${m.sha.slice(0, 7)} on ${who.name}'s approval.${r.sha ? ` Merge commit ${r.sha.slice(0, 7)}.` : ""}`);
      said = `The Brain merged ${name} at ${m.sha.slice(0, 7)}. Watch the Deploy production run on ${m.repo}, check the live site, then finish this card.`;
    } else {
      await closeEvent(db, mev, "refused", r.why);
      await addNote(db, BRAIN, ask.card_id, `The Brain did not merge ${name}: ${r.why}.`);
      said = `Approved, but the Brain did not merge: ${r.why}. Fix it, then ask again with ask_person (kind approval, with merge at the pull request's current head).`;
      // Only the person can fix this one: it goes straight back to their queue with the fix, and the card waits there.
      if (r.person) {
        await askPerson(db, BRAIN, ask.card_id, [{ kind: "action", text: r.person.text, how: r.person.how, then: `The Brain did not merge ${name}. Once this is done, the session asks you to approve it again and the Brain merges it.` }]);
        said = `Approved, but the Brain did not merge: ${r.why}. The person has the fix in their queue; when it comes back, ask again with ask_person (kind approval, with merge at the pull request's current head).`;
      }
    }
  }
  const split = await splitAsks(db, ask.card_id), left = split.mine;
  const card = await getCard(db, ask.card_id);
  if (!left.length && (card.lane === "needs" || bySchedule(card))) {
    const answered = (await cardAsks(db, ask.card_id, "answered")).map((a) => `${a.text} Answer: ${a.answer}.${a.note ? ` ${a.note}` : ""}`);
    const back = nextStep(split);
    const action = `${back ? `${back}\n` : ""}${said || (back ? "The other answers are in." : "Every answer is in. Continue.")}\n${answered.join("\n")}`.slice(0, 2000);
    await updateCard(db, actor, card.id, card.version, card.owner ? { lane: "progress", action } : { lane: "queued", action });
  } else if (left.length) {
    await updateCard(db, actor, card.id, card.version, { action: nextStep(split) });
    await snoozeScheduled(db, card.id);
  }
  return { ask: shapeAsk(await db.first("SELECT * FROM asks WHERE tenant_id = ?1 AND id = ?2", ask.id)), open_on_card: left.length, card: await getCard(db, ask.card_id), merged };
}

/** Take an ask back: it was answered another way, or is no longer needed. */
export async function withdrawAsk(db, actor, id, { quiet = false, reason = null, next = null } = {}) {
  const who = requireActor(actor);
  const row = await db.first("SELECT * FROM asks WHERE tenant_id = ?1 AND id = ?2", String(id || ""));
  if (!row) throw new HttpError(404, "no such ask");
  if (row.state !== "open") throw new HttpError(409, `this was already ${row.state}`);
  // An assistant that takes an ask off the person's list says why, on the card, and what it does next. On 13 Nov an ask
  // was withdrawn with neither, the card read "The ask was withdrawn. Continue." and the work stopped there.
  const self = who.kind === "assistant" && !quiet;
  if (self) {
    if (typeof reason !== "string" || reason.trim().length < 12) throw new HttpError(400, "reason: say why this ask is no longer needed (it is written on the card)");
    if (typeof next !== "string" || next.trim().length < 12) throw new HttpError(400, "next: your next step on this card, which becomes its next step");
  }
  const ev = await openEvent(db, { cardId: row.card_id, actor: who, kind: "ask", changes: { withdrawn: row.text } });
  await db.run("UPDATE asks SET state = 'withdrawn', answered_by = ?2, answered_at = datetime('now') WHERE tenant_id = ?1 AND id = ?3 AND state = 'open'", who.name, row.id);
  await closeEvent(db, ev, "done");
  if (quiet) return { withdrawn: row.id };
  if (self) await addNote(db, actor, row.card_id, `Withdrew the ask "${row.text.slice(0, 200)}": ${reason.trim().slice(0, 1000)}`,
    // The browser session finished it: the agent that asked hears so, as it would have heard the person's answer.
    row.browser_agent && row.browser_agent === who.agent && row.agent && row.agent !== who.agent ? { to: row.agent } : {});
  // The card's next step is its open asks, so it changes with them. With none left it goes back to its owner.
  const split = await splitAsks(db, row.card_id), left = split.mine, card = await getCard(db, row.card_id);
  const step = [nextStep({ mine: [], away: split.away, browser: split.browser }), self ? next.trim() : "The ask was withdrawn. Continue."].filter(Boolean).join("\n").slice(0, 2000);
  if (left.length) await updateCard(db, actor, card.id, card.version, { action: nextStep(split) });
  else if (card.lane === "needs" || bySchedule(card)) await updateCard(db, actor, card.id, card.version, card.owner ? { lane: "progress", action: step } : { lane: "queued", action: step });
  else if (self) await updateCard(db, actor, card.id, card.version, { action: step });
  if (left.length) await snoozeScheduled(db, card.id);
  return { withdrawn: row.id, open_on_card: left.length };
}

/**
 * P238 (the owner, 16 Dec, card c692cc17): "when I submit feedback on the CRM, I want to do it only in the CRM and have the
 * Brain card updated." The CRM calls this when the person approves or sends back a site there. Every open ask that
 * names the site's domain is closed with what was decided, the asker is told on the card, and the person never has
 * to answer the same review twice. Only an assistant's token calls it; the person's own answers come from the CRM.
 */
// A site review, as the board reads one for its Approve button (board.js REVIEW): it says Approve, then Send back.
export const REVIEW = /\bApprove\b[^\n]{0,40}\bSend back\b|\bapprove it or send it back\b/i;
const isReview = (r) => (r.kind === "action" || r.kind === "approval") && REVIEW.test(`${r.text}\n${r.how || ""}`);

export async function resolveSite(db, actor, input) {
  const who = requireActor(actor);
  if (who.kind !== "assistant") throw new HttpError(403, "only the CRM or an assistant reports a site's review");
  const b = input && typeof input === "object" ? input : {};
  const site = String(b.site || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(site)) throw new HttpError(400, "site is the site's domain, like example.com");
  if (b.outcome !== "approved" && b.outcome !== "sent_back") throw new HttpError(400, "outcome is approved or sent_back");
  const note = String(b.note || "").trim().slice(0, 1000);
  if (b.outcome === "sent_back" && note.length < 3) throw new HttpError(400, "note: what to change, as the person wrote it");
  const by = String(b.by || "the person").trim().slice(0, 120);
  // The domain as a word, so "reed.com" never closes the ask about "lawreed.com".
  const word = new RegExp("(^|[^a-z0-9.-])(www\\.)?" + site.replace(/[.]/g, "\\.") + "($|[^a-z0-9-])", "i");
  // P239 (16 Dec): only the site's review closes. An open ask to call the firm, or to approve an email to
  // it, also names the domain and must stay open. A review is an action or approval ask that says Approve or Send back.
  const named = (await db.all("SELECT * FROM asks WHERE tenant_id = ?1 AND state = 'open'")).filter((r) => word.test(r.text) || word.test(r.how || ""));
  const open = named.filter(isReview), left_open = named.filter((r) => !isReview(r)).map((r) => r.id);
  if (!open.length) return { site, closed: [], left_open };
  const said = b.outcome === "approved" ? `Approved in the CRM by ${by}` : `Sent back in the CRM by ${by}`;
  const closed = [];
  for (const row of open) {
    const card = await getCard(db, row.card_id);
    const next = b.outcome === "approved" ? `${site} was approved in the CRM. Carry on with its outreach when the person says so.` : `${site} was sent back in the CRM: ${note}. Rebuild it and ask again.`;
    await withdrawAsk(db, actor, row.id, { reason: `${said}${note ? `: ${note}` : "."}`, next });
    // The asker hears it in its inbox, addressed to it, as it would hear an answer given in the Brain. Only a person
    // writes an instruction, so it is a note sent to the agent.
    await addNote(db, actor, row.card_id, `${row.text}\nAnswer: ${b.outcome === "approved" ? "Approved" : "Sent back"} in the CRM by ${by}.${note ? ` ${note}` : ""}`, { repeat: true, to: row.agent || card.owner || null });
    closed.push(row.id);
  }
  return { site, closed, left_open };
}
