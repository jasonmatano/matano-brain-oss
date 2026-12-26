// P197 (card 4b6555ab, 7 Dec): D1 stayed overloaded after P195 and P196. Each open board asks for the whole card
// list every 30 seconds, and every agent's board read does the same, so the same list was worked out again and again
// while nothing had changed. Every write opens an event before it happens (CLAUDE.md), so the newest event says
// whether anything changed: the list is kept with that stamp and given again while the stamp holds, for at most
// BOARD_CACHE_MS (the stalled flag, idle counts and agents talking move with the clock). A list worked out while a
// write is still under way (a recent event still 'started') is not kept, so it cannot outlive that write.
export const BOARD_CACHE_MS = 60000;
const RECENT = 20;

/** The newest event id, or null when a recent write has not finished (nothing should be kept on it). */
async function stampOf(db) {
  const rows = await db.all(`SELECT id, state FROM events WHERE tenant_id = ?1 ORDER BY id DESC LIMIT ${RECENT}`);
  if (rows.some((r) => r.state === "started")) return null;
  return rows.length ? rows[0].id : 0;
}

/**
 * The board's card list for these options, built by build() or given again from the kept copy. Only a plain board
 * read is kept (no search words), so the kept lists stay few.
 */
export async function boardCards(db, opts, build, now = Date.now()) {
  if (opts.q) return build();
  const key = `board:${JSON.stringify(opts)}`;
  const stamp = await stampOf(db);
  const had = db.kept.get(key);
  if (stamp !== null && had && had.stamp === stamp && now - had.at < BOARD_CACHE_MS) return had.cards;
  const cards = await build();
  if (stamp !== null) db.kept.set(key, { stamp, at: now, cards });
  else db.kept.delete(key);
  return cards;
}
