// READ_ONLY: a board that can be read and exported but not changed. Off unless it is set. "1" uses the sentence
// below; any other text is shown to people as it is, so whoever set it can say why and what to do.
//
// It is kept in two places: handle() in src/index.js refuses every write under /api/, and src/mcp.js refuses every
// tool that is not marked readOnlyHint. Signing in and out, and taking a token back, still work.
// tests/readonly.test.mjs runs every read and checks that the database is the same afterwards.
const PLAIN = "This board is read only right now.";
const STILL = " Nothing can be changed, but everything can still be read and exported.";

/** What people are told, or null when the board can be changed. */
export function readOnly(env) {
  const v = String((env && env.READ_ONLY) || "").trim();
  if (!v || /^(0|no|off|false)$/i.test(v)) return null;
  return (/^(1|yes|on|true)$/i.test(v) ? PLAIN : v.slice(0, 300)) + STILL;
}
