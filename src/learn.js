// The learning profile (P181, card 6929dee4). The capture box asks "this reads like..." when the words and the kind
// disagree. Each answer is kept, and per trigger word the Brain learns: when the owner usually keeps their own kind it stops
// asking, and when he usually takes the guess it picks the guess for him. A kind a person sets on a capture is kept as
// well, so a coordinator sorting the next capture with the same word sees what was chosen before. Append only: a
// reset is a line that makes the word start over, never a delete.
import { HttpError, openEvent, closeEvent, requireActor } from "./cards.js";
import { triggerOf, isTriggerWord } from "./guess.js";

export const CHOICE_KINDS = ["auto", "issue", "todo", "idea", "feature", "problem", "ticket", "business", "personal", "sop", "runbook"];
const PROBLEMISH = ["issue", "problem", "ticket"];
const MIN = 3, SURE = 0.75;

/** Keep one answer. kept is worked out: the person kept their own kind when it disagrees with the guess. */
export async function recordChoice(db, actor, input, source = "prompt") {
  const who = requireActor(actor);
  const b = input && typeof input === "object" ? input : {};
  const text = typeof b.text === "string" ? b.text.trim() : "";
  const t = triggerOf(text);
  if (!t) throw new HttpError(400, "these words have no trigger word to learn from");
  if (!CHOICE_KINDS.includes(b.chosen)) throw new HttpError(400, `kind is one of ${CHOICE_KINDS.join(", ")}`);
  const kept = (t.guess === "problem") !== PROBLEMISH.includes(b.chosen);
  const ev = await openEvent(db, { subject: `learn:${t.word}`, actor: who, kind: "setting", changes: { learn: { word: t.word, guess: t.guess, chosen: b.chosen, kept, source } } });
  await db.run("INSERT INTO kind_choices (tenant_id, word, guess, chosen, kept, source, text, created_by, created_by_kind) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
    t.word, t.guess, b.chosen, kept ? 1 : 0, source, text.slice(0, 300), who.name, who.kind);
  await closeEvent(db, ev, "done");
  return { word: t.word, guess: t.guess, chosen: b.chosen, kept };
}

// Each word's answers since its last reset.
async function since(db) {
  const resets = await db.all("SELECT word, MAX(after_id) AS after_id FROM kind_resets WHERE tenant_id = ?1 GROUP BY word");
  const after = new Map(resets.map((r) => [r.word, r.after_id]));
  const rows = await db.all("SELECT id, word, guess, chosen, kept, source FROM kind_choices WHERE tenant_id = ?1 ORDER BY id");
  return rows.filter((r) => r.id > (after.get(r.word) || 0));
}

/** Per trigger word from the prompt: how often kept and swapped, and the rule the capture box follows. */
export async function learned(db) {
  const by = new Map();
  for (const r of await since(db)) {
    if (r.source !== "prompt") continue;
    const w = by.get(r.word) || { word: r.word, guess: r.guess, kept: 0, swapped: 0 };
    if (r.kept) w.kept++; else w.swapped++;
    by.set(r.word, w);
  }
  return [...by.values()].map((w) => {
    const n = w.kept + w.swapped;
    const rule = n < MIN ? "ask" : w.kept / n >= SURE ? "skip" : w.swapped / n >= SURE ? "swap" : "ask";
    return { ...w, rule };
  }).sort((a, b) => (b.kept + b.swapped) - (a.kept + a.swapped) || a.word.localeCompare(b.word));
}

/** Start a word over. Only a person may: it changes how the box treats what they type. */
export async function resetWord(db, actor, word) {
  const who = requireActor(actor);
  if (who.kind !== "person") throw new HttpError(403, "only a person resets what the Brain has learned");
  if (!isTriggerWord(word)) throw new HttpError(400, "that is not a trigger word");
  const top = await db.first("SELECT MAX(id) AS id FROM kind_choices WHERE tenant_id = ?1");
  const ev = await openEvent(db, { subject: `learn:${word}`, actor: who, kind: "setting", changes: { learn: { word, reset: true } } });
  await db.run("INSERT INTO kind_resets (tenant_id, word, after_id, created_by) VALUES (?1, ?2, ?3, ?4)", word, top?.id || 0, who.name);
  await closeEvent(db, ev, "done");
  return { word, reset: true };
}

/** For a coordinator: the kinds people chose before for the trigger word in these words, or null. */
export async function chosenBefore(db, texts) {
  const words = new Map(texts.map((x) => [x.id, triggerOf(x.text)?.word]).filter((x) => x[1]));
  if (!words.size) return new Map();
  const tally = new Map();
  for (const r of await since(db)) {
    const k = tally.get(r.word) || {};
    k[r.chosen] = (k[r.chosen] || 0) + 1;
    tally.set(r.word, k);
  }
  const out = new Map();
  for (const [id, word] of words) if (tally.has(word)) out.set(id, { word, kinds: tally.get(word) });
  return out;
}
