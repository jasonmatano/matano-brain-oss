// P122 (card 9fb04b4f, audit item 9): areas were typed many ways ("Gallery", "Gallery Site", "crm", "CRM").
// A new or changed area that differs from one in use only by case, spaces or punctuation takes the spelling most
// cards use, and the board's area chips count such spellings as one.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, updateCard, areaKey } from "../src/cards.js";
import { BOARD_JS } from "../src/board.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const person = { name: "sam@example.com", kind: "person" };
const fresh = () => { const { env } = world(); return tenantDb(env.DB, "acme"); };

test("an area spelled another way takes the spelling most cards use", async () => {
  const db = fresh();
  await createCard(db, person, { title: "One", area: "Get Clients" });
  await createCard(db, person, { title: "Two", area: "Get Clients" });
  await createCard(db, person, { title: "Odd", area: "GetClients" });
  assert.equal((await createCard(db, person, { title: "Three", area: "getclients" })).area, "Get Clients");
  const c = await createCard(db, person, { title: "Four", area: "Brand new area" });
  assert.equal(c.area, "Brand new area");
  assert.equal((await updateCard(db, person, c.id, c.version, { area: "GET-CLIENTS" })).area, "Get Clients");
  assert.equal(areaKey("Sales & CRM"), "salescrm");
});

test("the board's area chips count spellings of one area together, and filter by it", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function areas()"), BOARD_JS.indexOf("// A card in Ready for release that nobody"));
  assert.match(fn, /areaKey\(c\.area\)/);
  assert.match(BOARD_JS, /const areaKey = \(s\) => String\(s \|\| ""\)\.toLowerCase\(\)\.replace\(/);
  assert.match(BOARD_JS, /cards\.filter\(\(c\) => areaKey\(c\.area\) === areaFilter\)/);
});
