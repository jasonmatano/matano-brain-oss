// The CRM and Syncro are optional: an install that never set one up is never told about it.
import test from "node:test";
import assert from "node:assert/strict";
import { respond } from "../src/index.js";
import { askBrain } from "../src/askbrain.js";
import { GUIDE, GUIDE_SHORT } from "../src/guide.js";
import { createCard } from "../src/cards.js";
import { tenantDb } from "../src/db.js";
import { world } from "./helpers/d1.mjs";

const me = (env) => respond(new Request("https://brain.test/api/me", { headers: { "x-brain-tenant": "acme", "x-brain-actor": "p@acme.test", "x-brain-role": "owner" } }), env).then((r) => r.json());

test("Ask the Brain says nothing of a system with no address, and says so when its address is set and its key is not", async () => {
  const { env } = world(), db = tenantDb(env.DB, "acme");
  await createCard(db, { name: "p@acme.test", kind: "person" }, { title: "Router replacement" });
  const plain = await askBrain(env, db, "router replacement");
  assert.equal(plain.sources.length, 1, "the question found nothing, so this proves nothing");
  assert.deepEqual([plain.crm, plain.syncro], [null, null]);
  const half = await askBrain({ ...env, CRM_ORIGIN: "https://crm.example", SYNCRO_ORIGIN: "https://syncro.example" }, db, "router replacement");
  assert.deepEqual([half.crm.on, half.syncro.on], [false, false]);
});

test("the page is told the ticket system's name only when one is connected", async () => {
  const { env } = world();
  assert.equal("tickets" in (await me(env)), false);
  assert.equal((await me({ ...env, SYNCRO_ORIGIN: "https://syncro.example" })).tickets, "Syncro");
});

test("the assistants' guide names no ticket system", () => assert.doesNotMatch(GUIDE + GUIDE_SHORT, /syncro/i));
