// P218 (card b1adf65d, Sam 11 Dec 02:41Z: "why is something with the northwind digital change going to an ios codex
// chat?"). An idea about Northwind branding went to Codex Gallery Site IOS Development, because it holds the Reviewer
// role (for iOS contract review) and was the only reviewer seen in the last hour. A coordinator spans every business,
// so an idea goes to a coordinator first, live or not, and to a specialist reviewer only when there is no coordinator.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { putAgent } from "../src/work.js";
import { sendIdea, reviewer } from "../src/ideas.js";
import { world } from "./helpers/d1.mjs";

const person = { name: "sam", kind: "person" };
const seen = (d, name, minutes) => d.prepare("UPDATE agents SET last_seen_at = datetime('now', ?) WHERE name = ?").run(`-${minutes} minutes`, name);

test("an idea goes to a coordinator who reviews, even a quiet one, before a live specialist reviewer", async () => {
  const { d, env } = world();
  const db = tenantDb(env.DB, "northwind");
  await putAgent(db, person, { name: "Codex iOS", provider: "codex", roles: ["Engineer", "Reviewer"] });
  await putAgent(db, person, { name: "Business-Main", provider: "claude", roles: ["Coordinator", "Reviewer"] });
  await putAgent(db, person, { name: "Old Main", provider: "claude", roles: ["Coordinator", "Reviewer"] });
  seen(d, "Codex iOS", 5); seen(d, "Business-Main", 240); seen(d, "Old Main", 3000);
  assert.equal(await reviewer(db), "Business-Main", "the most recently seen coordinator reviews, not the live specialist");
  const idea = await sendIdea(db, person, { text: "Use Northwind Digital as the site, but label it Northwind IT" });
  assert.equal(idea.owner, "Business-Main");
  seen(d, "Old Main", 1);
  assert.equal(await reviewer(db), "Old Main", "a live coordinator comes first");
});

test("a plain coordinator still comes before a specialist reviewer; with no coordinator a reviewer reviews", async () => {
  const { d, env } = world();
  const db = tenantDb(env.DB, "northwind");
  await putAgent(db, person, { name: "Codex iOS", provider: "codex", roles: ["Engineer", "Reviewer"] });
  await putAgent(db, person, { name: "Helper2", provider: "other", roles: ["Coordinator"] });
  seen(d, "Codex iOS", 5); seen(d, "Helper2", 600);
  assert.equal(await reviewer(db), "Helper2");
  d.prepare("UPDATE agents SET roles_json = '[]' WHERE name = 'Helper2'").run();
  assert.equal(await reviewer(db), "Codex iOS", "with no coordinator at all, a reviewer is still better than nobody");
});
