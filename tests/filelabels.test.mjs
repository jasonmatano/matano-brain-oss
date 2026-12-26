// P117: an attachment says which agent and which AI added it, and a voice note plays in place (Dec 3 review).
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, addNote } from "../src/cards.js";
import { BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

test("a file on a log line carries the agent that wrote the line", async () => {
  const { d, env } = world(); seedAgents(d, ["Brain-Build"]);
  const db = tenantDb(env.DB, "northwind");
  const bot = { name: "sam via Claude", kind: "assistant", agent: "Brain-Build" };
  const c = await createCard(db, bot, { title: "Mockup", owner: "Brain-Build", lane: "progress", action: "Review" });
  const line = await addNote(db, bot, c.id, "Screenshot of the new header");
  d.prepare("INSERT INTO files (tenant_id, id, card_id, log_id, name, type, size, uploaded_by, uploaded_by_kind) VALUES ('northwind', 'f1', ?, ?, 'h.png', 'image/png', 10, 'sam via Claude', 'assistant')").run(c.id, line.id);
  const { cardFull } = await import("../src/files.js");
  const full = await cardFull(db, c.id);
  assert.equal(full.files[0].agent, "Brain-Build");
});

test("the card shows who and which AI attached each file, and plays audio in place", () => {
  new Function(BOARD_JS);
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function fileBy("), BOARD_JS.indexOf("function fileNode("));
  const fileBy = new Function("roster", "PROVIDER", fn.replace(/^function fileBy\(f\) \{/, "return (f) => {"))(
    [{ name: "Brain-Build", provider: "claude" }, { name: "Codex (ads and tracking)", provider: "codex" }], { claude: "Claude", codex: "Codex" });
  assert.equal(fileBy({ agent: "Brain-Build", uploaded_by: "sam via Claude", uploaded_by_kind: "assistant" }), "Brain-Build · Claude");
  assert.equal(fileBy({ agent: "Codex (ads and tracking)", uploaded_by: "sam via Codex", uploaded_by_kind: "assistant" }), "Codex (ads and tracking) · Codex");
  assert.equal(fileBy({ agent: null, uploaded_by: "sam via Grok", uploaded_by_kind: "assistant" }), "Grok");
  assert.equal(fileBy({ uploaded_by: "sam", uploaded_by_kind: "person" }), "sam");
  assert.match(BOARD_JS, /f\.type\.startsWith\("audio\/"\) \? el\("audio", \{ class: "voice"/);
});

test("voice notes are taken: an iPhone voice memo (.m4a) and the common audio types", async () => {
  const { TYPES } = await import("../src/files.js");
  const { BOARD_JS: js } = await import("../src/board.js");
  const picker = JSON.parse(/const FILE_TYPES = (\[[^\]]*\]);/.exec(js)[1]);
  for (const t of ["audio/mp4", "audio/x-m4a", "audio/mpeg", "audio/wav", "audio/webm"]) { assert.ok(TYPES[t], t); assert.ok(picker.includes(t), "picker " + t); }
  assert.deepEqual([...picker].sort(), Object.keys(TYPES).sort(), "the page offers exactly what the server takes");
});
