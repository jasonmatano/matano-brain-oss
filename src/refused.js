// When an approved action is refused, it comes back to the person (card dc0f3ebb, item 6).
//
// The owner, 19 Nov 2026: "for cases where my click of approval dont work, i should get a card sent back to me to make a
// change in the session or whatever is needed to allow that permission if it cant be done." A session whose own
// permission check refuses a command the person approved reports it with report_refused, and the Brain puts an action
// ask in the person's queue: which window, on which machine, the exact words to type, and what happens after. The
// session does not stop silently, retry, or hand the command to another session. The Brain's own merge failures that
// only the person can fix come back the same way (src/asks.js, src/merge.js).
import { HttpError, getCard, addNote, requireActor } from "./cards.js";
import { askPerson } from "./asks.js";

const line = (v, name, max, { required = true } = {}) => {
  if (v === undefined || v === null || v === "") { if (required) throw new HttpError(400, `${name} is needed`); return null; }
  if (typeof v !== "string" || /[\r\n]/.test(v)) throw new HttpError(400, `${name} is one line of text`);
  const t = v.trim();
  if (!t || t.length > max) throw new HttpError(400, `${name} is 1 to ${max} characters`);
  return t;
};

/** An assistant reports that its own permission check refused a command the person approved. Files the ask; returns it. */
export async function reportRefused(db, actor, cardId, input) {
  const who = requireActor(actor);
  if (who.kind !== "assistant") throw new HttpError(403, "a session reports its own refused command; a person answers the ask it files");
  const b = input && typeof input === "object" ? input : {};
  const command = line(b.command, "command", 300), session = line(b.session, "session", 80);
  const machine = line(b.machine, "machine", 80, { required: false }), why = line(b.why, "why", 300, { required: false });
  const card = await getCard(db, cardId);
  const where = `the ${session} window${machine ? ` on ${machine}` : ""}`;
  await addNote(db, who, card.id, `Refused: my permission check stopped the approved command \`${command}\`${why ? ` (${why})` : ""}. The person is asked to allow it in ${where}.`);
  return askPerson(db, actor, card.id, [{
    kind: "action",
    text: `Let ${session} run the command you approved on this card`,
    how: [
      `Open ${where}.`,
      `Type: run \`${command}\` now, I approved it on the Brain`,
      "If it shows a prompt to allow the command, press Yes.",
      ...(why ? [`It was stopped because: ${why}`] : []),
    ].join("\n"),
    then: `${session} runs it and carries on with this card. If it is refused again, ${session} says so here with the exact message.`,
  }]);
}
