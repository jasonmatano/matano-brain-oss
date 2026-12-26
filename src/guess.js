// The words that make the capture box ask "this reads like..." (P153, P181). One list, used by the page (guessKind and
// triggerWord in board.js are built from it) and by the learning profile, so both find the same trigger word.
export const PROBLEM_WORDS = ["broken", "bug", "bugs", "error", "errors", "crash", "crashes", "crashed", "fail", "fails", "failed", "failing", "stuck",
  "missing", "wrong", "not working", "doesn't work", "does not work", "won't", "can't", "cannot", "unable", "no way to", "disappeared", "blank"];
export const IDEA_WORDS = ["idea", "what if", "could we", "we could", "we should", "would be nice", "would be great", "would be cool", "how about",
  "maybe we", "feature", "i wish"];
// Regex sources, with single backslashes, for building a RegExp here or pasting into the page's script.
export const PROBLEM_RE = "\\b(" + PROBLEM_WORDS.join("|") + ")\\b";
export const IDEA_RE = "\\b(" + IDEA_WORDS.join("|") + ")\\b";
const P = new RegExp(PROBLEM_RE), I = new RegExp(IDEA_RE);

/** The guess and the word that made it, or null: a problem word wins over an idea word, as on the page. */
export function triggerOf(text) {
  const t = String(text || "").toLowerCase().replace(/’/g, "'");
  const p = t.match(P);
  if (p) return { guess: "problem", word: p[1] };
  const i = t.match(I);
  return i ? { guess: "idea", word: i[1] } : null;
}
export const isTriggerWord = (w) => PROBLEM_WORDS.includes(w) || IDEA_WORDS.includes(w);
