import test from "node:test";
import assert from "node:assert/strict";
import { toImport } from "../scripts/board-export.mjs";
import { importCards } from "../src/importer.js";
import { tenantDb } from "../src/db.js";
import { world } from "./helpers/d1.mjs";

test("a saved card store becomes an import the importer accepts, with store keys dropped and named", async () => {
  const docs = [
    { name: "task-b", doc: { version: 7, data: { title: "Two", lane: "staging", log: ["plain line", { at: "2026-11-09T05:38:00Z", actor: "main", text: "Merged", extra: 1 }] } } },
    { name: "task-a", doc: { id: "task-a", title: "One", lane: "needs", updated: "2026-11-09T08:45:00Z", created_by: "x", links: [{ label: "PR", url: "https://github.com/x/y/pull/1" }] } },
  ];
  const { body, dropped } = toImport(docs);
  assert.deepEqual(dropped, ["created_by"]);
  assert.deepEqual(body.cards.map((c) => c.id), ["task-a", "task-b"]);
  assert.deepEqual(body.cards[1].log, [{ text: "plain line" }, { at: "2026-11-09T05:38:00Z", actor: "main", text: "Merged" }]);
  const { env } = world();
  const db = tenantDb(env.DB, "northwind");
  const r = await importCards(db, "sam@northwindit.com", { cards: body.cards, dry_run: false });
  assert.equal(r.created, 2);
  assert.equal(r.log_lines, 2);
});
