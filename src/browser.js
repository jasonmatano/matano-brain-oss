// Steps in a website go to the browser session first (the owner, 26 Dec 2026, card 613433fc: "any steps like this
// should have the card assigned to you to have as much of it done as possible before it comes back to me").
//
// An action ask whose steps are done in a website or an admin console is saved as asked, but the agent with the Browser
// work role gets it first, as a line on the card addressed to it. It does what it can in the person's signed-in
// browser and corrects the ask down to what is left. Until then the ask is not in the person's queue. With no word
// after HOLD_MINUTES it reaches them as it was written, and with no browser session around it goes to them at once.
const stampAt = (t) => new Date(t).toISOString().slice(0, 19).replace("T", " ");

export const HOLD_MINUTES = 90;
// Its hourly run may be a little late; a session quiet for longer than this is not waited for.
export const LIVE_MINUTES = 90;

// What only the person can do, by how the ask opens: judging something, talking to somebody, answering.
const PERSONAL = /^\s*(?:please\s+)?(?:review|read|look\s+(?:at|over|through)|watch|listen|check|click\s+through|test|try|call|text|message|reply|answer|type|tell|say|press|tap|approve|choose|pick|decide|sign\s+in|log\s+in|allow|run|record|print|mail)\b/i;
// Steps on a computer, not in a website.
const ELSEWHERE = /\bterminal\b|\bnpx\s|\bssh\s|\bin\s+(?:the|a)\s+[\w-]+\s+window\b|\bwindow\s+on\b/i;
const SITE = /(?<![@\w.-])(?:https?:\/\/\S+|(?:[a-z0-9-]+\.)+(?:com|net|org|io|dev|app|gov|edu|co|us|cloud)\b)|\badmin\s+(?:center|console|portal|panel)\b|\b(?:in|open|to)\s+(?:the\s+)?(?:cloudflare|github|entra|microsoft 365|google (?:cloud|ads|workspace|admin)|stripe|telnyx|godaddy|namecheap)\b/i;

/** Whether an ask's steps are done in a website. The asker's own word (browser: true or false) wins. */
export function inBrowser(a) {
  if (a.kind !== "action") return false;
  if (typeof a.browser === "boolean") return a.browser;
  const all = `${a.text}\n${a.how || ""}`;
  return !PERSONAL.test(a.text) && !ELSEWHERE.test(all) && SITE.test(all);
}

/** The browser session to send steps to: one seen lately, and one that only does browser work before one with other jobs. */
export async function browserAgent(db, now = Date.now()) {
  const rows = await db.all("SELECT name, roles_json, last_seen_at FROM agents WHERE tenant_id = ?1 AND removed_at IS NULL AND dormant_at IS NULL AND last_seen_at >= ?2 ORDER BY last_seen_at DESC, name", stampAt(now - LIVE_MINUTES * 60000));
  const able = rows.map((r) => { try { return { name: r.name, roles: JSON.parse(r.roles_json || "[]") }; } catch { return { name: r.name, roles: [] }; } })
    .filter((a) => a.roles.some((x) => /^browser work$/i.test(x)));
  return (able.find((a) => a.roles.length === 1) || able[0] || {}).name || null;
}

/** With the browser session, and not in the person's queue yet. */
export const withBrowser = (a, now = Date.now()) => !!a.browser_until && a.browser_until > stampAt(now);

/** What the browser session is told, on the card. */
export function browserLine(a, id) {
  const head = `Browser steps for you first (ask ${id}). Do as many as you can in the person's signed-in browser, then hand over only what is left. "${a.text}"\n`;
  const tail = `\n\nStop before signing in, before creating, copying or pasting a secret (a token, key or password), and before anything that spends money, sends a message or changes a client's account. Those stay with the person, with the exact price or change shown.
Something left: ask_person on this card with replaces ["${id}"] and only the remaining steps, naming the page you left open. Nothing left: withdraw_ask with what you did as the reason. None of it possible: ask_person with replaces and the same steps. The answer still goes to ${a.asker || "the agent that asked"}. With no word from you in ${HOLD_MINUTES} minutes, the person gets the ask as it was written.`;
  const room = 3900 - head.length - tail.length, how = a.how || "";
  return head + (how.length > room ? `${how.slice(0, room - 40)}\n(cut here; the rest is on the ask)` : how) + tail;
}
