// Auto in the capture box (P177, card a5e83027; the owner 5 Dec 2026: "have a coordinator classify what the owner types,
// setting the kind automatically, instead of the owner picking it"). Auto files the words in the Inbox as a capture card.
// A coordinator, or a person, then sets the kind with sort_capture. A card kind turns the same card into that kind,
// with the same lane, owner and action as picking it by hand, so pictures stay on it. A note, an SOP or a runbook is
// kept where it belongs and the capture card closes saying where. The log says which kind was set and by whom.
import { HttpError, createCard, updateCard, getCard, addNote, requireActor, boardFixer } from "./cards.js";
import { writeNote } from "./notes.js";
import { remember } from "./knowledge.js";
import { reviewer, IDEA_AREA } from "./ideas.js";
import { recordChoice } from "./learn.js";
import { triggerOf } from "./guess.js";

export const CAPTURE_AREA = "Capture";
const TAIL = "\n\nSent with Auto from the capture box";
export const SORT_KINDS = { issue: "Problem", todo: "To do", idea: "Idea", feature: "Feature request", problem: "Problem with the Brain",
  business: "Business note", personal: "Personal note", sop: "SOP", runbook: "Runbook" };
const ACTION = "Coordinator: read it and set its kind with sort_capture (issue, todo, idea, feature, problem, business, personal, sop or runbook), with an owner where it is work.";

/** File what a person typed, for a coordinator to set the kind of. */
export async function fileCapture(db, actor, input) {
  requireActor(actor);
  const b = input && typeof input === "object" ? input : {};
  const text = typeof b.text === "string" ? b.text.trim() : "";
  if (!text) throw new HttpError(400, "send the words to file");
  if (text.length > 8000) throw new HttpError(400, "at most 8000 characters");
  const page = typeof b.page === "string" && b.page.startsWith("/") ? b.page.slice(0, 200) : null;
  return createCard(db, actor, { title: text.split("\n")[0].slice(0, 150), lane: "inbox", area: CAPTURE_AREA, priority: "normal",
    detail: text + TAIL + (page ? " on " + page : "") + ".", action: ACTION });
}

const wordsOf = (detail) => { const s = String(detail || ""); const i = s.lastIndexOf(TAIL); return (i >= 0 ? s.slice(0, i) : s).trim(); };

/** Set the kind of a capture card. Only a coordinator agent or a person may, and only once. */
export async function sortCapture(db, actor, id, input) {
  const who = requireActor(actor);
  const b = input && typeof input === "object" ? input : {};
  if (who.kind !== "person") {
    const a = who.agent ? await db.first("SELECT roles_json FROM agents WHERE tenant_id = ?1 AND name = ?2 AND removed_at IS NULL", who.agent) : null;
    if (!a || !/coordinat/i.test(a.roles_json || "")) throw new HttpError(403, "only a coordinator or a person sets the kind of a capture");
  }
  const card = await db.first("SELECT id, area, lane, detail, version FROM cards WHERE tenant_id = ?1 AND id = ?2", String(id || ""));
  if (!card) throw new HttpError(404, "no such card");
  if (card.area !== CAPTURE_AREA || card.lane === "done") throw new HttpError(409, "this is not a capture waiting for its kind");
  const kind = b.kind;
  if (!Object.hasOwn(SORT_KINDS, kind)) throw new HttpError(400, `kind is one of ${Object.keys(SORT_KINDS).join(", ")}`);
  let owner = typeof b.owner === "string" && b.owner.trim() ? b.owner.trim() : null;
  if (owner && !(await db.first("SELECT name FROM agents WHERE tenant_id = ?1 AND name = ?2 AND removed_at IS NULL", owner))) throw new HttpError(400, `${owner} is not a registered agent`);
  const words = wordsOf(card.detail), first = (words.split("\n")[0] || "").slice(0, 150);
  const by = who.agent || who.name, said = `Kind set to ${SORT_KINDS[kind]} by ${by}.`;
  let patch, kept = null;
  // A person's sort teaches the Brain (P181): the next capture with the same trigger word shows it to the coordinator.
  const learn = () => (who.kind === "person" && triggerOf(words) ? recordChoice(db, actor, { text: words, chosen: kind }, "sort") : null);
  if (kind === "issue") patch = { title: "Problem: " + first, type: "problem", priority: "high", area: null, lane: owner ? "queued" : "inbox",
    action: owner ? "Look into it, fix it or say what it needs, and write on this card what you did." : "Coordinator: route this to whoever can fix it." };
  else if (kind === "problem") {
    owner = owner || await boardFixer(db, { type: "problem", area: "Board" });
    patch = { title: "Board problem: " + first, type: "problem", priority: "high", area: "Board", role: "Engineer", lane: "queued",
    action: "Reproduce it, fix it, and say on this card what changed." };
  } else if (kind === "todo") patch = { title: first, type: "todo", area: null, lane: owner ? "queued" : "needs", action: owner ? "Do this, and write on this card what you did." : "Your to do: " + first };
  else if (kind === "feature") patch = { title: "Feature: " + first, type: "feature", area: null, lane: "backlog",
    action: "Weigh it for the build list: what it does, for whom, and the effort. Start it only once a person says so." };
  else if (kind === "idea") {
    owner = owner || await reviewer(db);
    patch = { title: first, type: "idea", area: IDEA_AREA, role: "Reviewer", lane: owner ? "queued" : "inbox",
      action: "Evaluate this idea and write your feedback on this card as one line: Worth it (yes, no or maybe and why) | Effort | Risks | Next step. Then move the card to Backlog with that line as its summary. Ask the person only if you cannot judge it without them." };
  } else if (kind === "business" || kind === "personal") {
    if (words.length < 3) throw new HttpError(400, "too short for a note: pick another kind");
    kept = "Kept as a " + kind + " note.";
  } else {
    const lines = words.split("\n").map((x) => x.replace(/^\s*(?:\d+[.)]|[-*])\s*/, "").trim()).filter(Boolean);
    if (lines.length < 2) throw new HttpError(400, "an " + kind + " needs a title line and at least one step line: pick another kind");
    kept = { lines };
  }
  if (patch) {
    if (owner) patch.owner = owner;
    await updateCard(db, actor, card.id, card.version, patch, { personTodo: kind === "todo" && !owner });
    await addNote(db, actor, card.id, said + " Wrong? Change the card, or file it again with the right kind.");
    await learn();
    return getCard(db, card.id);
  }
  let summary;
  if (kind === "business" || kind === "personal") {
    const n = await writeNote(db, actor, { text: words, kind });
    summary = `${said} Kept in Notes as a ${kind} note under ${n.day}.`;
  } else {
    const e = await remember(db, actor, { kind, title: kept.lines[0].slice(0, 200), text: kept.lines[0], steps: kept.lines.slice(1) });
    summary = `${said} Kept in the Library as ${kind === "sop" ? "an SOP" : "a runbook"}: ${e.title}.`;
  }
  await updateCard(db, actor, card.id, card.version, { lane: "done", summary, action: null });
  await learn();
  return getCard(db, card.id);
}
