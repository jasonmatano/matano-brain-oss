// P88: client work on the board. A client is a firm enrolled in the CRM; the Brain keeps only a link to it (key, name,
// CRM domain, Syncro customer id) and a Client field on every card. Signed agreements, Syncro tickets and paid invoices
// reach the board through one intake that creates or moves the client's card, never a copy.
import test from "node:test";
import assert from "node:assert/strict";
import { tenantDb } from "../src/db.js";
import { createCard, updateCard, getCard, listCards } from "../src/cards.js";
import { syncClients, listClients, intake } from "../src/clients.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const crm = { name: "sam via CRM", kind: "assistant" }, bot = { name: "sam via Claude", kind: "assistant" }, person = { name: "sam", kind: "person" };
const is = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };
function fresh() {
  const { d, env } = world();
  seedAgents(d, ["Host-CRM", "Cowork-Web"]);
  return { d, db: tenantDb(env.DB, "northwind"), other: tenantDb(env.DB, "acme") };
}
const ENROLLED = [
  { key: "blueoakadvisory.co", name: "Blue Oak Advisory (Alex Marsh)", crm_domain: "blueoakadvisory.co", syncro_customer_id: 36700001 },
  { key: "brightteeth.com", name: "Bright Teeth (Dr Lane)", crm_domain: "brightteeth.com" },
];

test("the CRM sends the enrolled clients; the Brain keeps only the link, per workspace, and a second send updates in place", async () => {
  const { db, other } = fresh();
  assert.deepEqual(await syncClients(db, crm, ENROLLED), { clients: 2, changed: 2 });
  const list = await listClients(db);
  assert.deepEqual(list.map((c) => c.key), ["blueoakadvisory.co", "brightteeth.com"]);
  assert.equal(list[0].syncro_customer_id, 36700001);
  await syncClients(db, crm, [{ ...ENROLLED[1], name: "Bright Teeth Dental (Dr Lane)" }]);
  assert.equal((await listClients(db)).find((c) => c.key === "brightteeth.com").name, "Bright Teeth Dental (Dr Lane)");
  assert.equal((await listClients(db)).length, 2, "a client not in a later send is kept, not deleted");
  assert.deepEqual(await listClients(other), [], "another workspace never sees them");
  await assert.rejects(() => syncClients(db, crm, [{ name: "No key" }]), is(400, /key/));
  await assert.rejects(() => syncClients(db, crm, "nope"), is(400, /list/));
});

test("a card takes a client that is enrolled, refuses one that is not, and the board lists a client's cards", async () => {
  const { db } = fresh();
  await syncClients(db, crm, ENROLLED);
  const c = await createCard(db, bot, { title: "Harden Alex's Google Workspace", client: "blueoakadvisory.co", owner: "Host-CRM", lane: "queued" });
  assert.equal(c.client, "blueoakadvisory.co");
  await assert.rejects(() => createCard(db, bot, { title: "Unknown client work", client: "nobody.example" }), is(400, /not an enrolled client.*blueoakadvisory\.co/));
  const plain = await createCard(db, person, { title: "Internal work" });
  assert.equal(plain.client, null);
  const moved = await updateCard(db, person, plain.id, plain.version, { client: "brightteeth.com" });
  assert.equal(moved.client, "brightteeth.com");
  assert.deepEqual((await listCards(db, { client: "blueoakadvisory.co" })).map((x) => x.id), [c.id]);
});

test("intake from the CRM creates the client's card once and moves it on later events, with each event on its log", async () => {
  const { d, db } = fresh();
  await syncClients(db, crm, ENROLLED);
  const first = await intake(db, crm, { client: "blueoakadvisory.co", source: "agreement", ref: "HUMAN-2026-001", event: "signed",
    title: "Onboard Blue Oak Advisory: HUMAN-2026-001", detail: "Signed 16 Nov. Next steps from the agreement.", action: "Set up the Syncro customer, portal and agent link, then release next steps." });
  assert.equal(first.created, true);
  const card = await getCard(db, first.card_id);
  assert.equal(card.client, "blueoakadvisory.co");
  assert.equal(card.ref, "agreement:HUMAN-2026-001");
  assert.equal(card.lane, "inbox", "unassigned client work is sorted by a coordinator");
  const again = await intake(db, crm, { client: "blueoakadvisory.co", source: "agreement", ref: "HUMAN-2026-001", event: "paid", detail: "Paid $687.50 at signing.", action: "Payment in: release the next steps." });
  assert.equal(again.created, false);
  assert.equal(again.card_id, first.card_id);
  const after = await getCard(db, first.card_id);
  assert.equal(after.action, "Payment in: release the next steps.");
  assert.ok(after.log.some((l) => /^Agreement HUMAN-2026-001: paid\. Paid \$687\.50 at signing\./.test(l.text)));
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM cards WHERE ref = 'agreement:HUMAN-2026-001'").get().n, 1);
  // A ticket for a client goes to whoever holds that client's open work when an owner is named, else the inbox.
  const t = await intake(db, crm, { client: "brightteeth.com", source: "ticket", ref: "3301", event: "opened", title: "Bright Teeth: printer offline", owner: "Host-CRM" });
  assert.equal((await getCard(db, t.card_id)).lane, "queued");
  await assert.rejects(() => intake(db, crm, { client: "nobody.example", source: "ticket", ref: "1", event: "opened", title: "x y z" }), is(400, /not an enrolled client/));
  await assert.rejects(() => intake(db, crm, { client: "brightteeth.com", source: "fax", ref: "1", event: "opened", title: "x y z" }), is(400, /source/));
  await assert.rejects(() => intake(db, person, { client: "brightteeth.com", source: "ticket", ref: "9", event: "opened", title: "x y z" }), is(403));
});

test("the Worker, the MCP tools and the roles carry clients, and browser work has its own role", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(src, /path === "\/api\/clients"/);
  assert.match(src, /path === "\/api\/intake" && request\.method === "POST"/);
  const mcp = fs.readFileSync(new URL("../src/mcp.js", import.meta.url), "utf8");
  assert.match(mcp, /name: "list_clients"/);
  assert.match(mcp, /client: \{ type: "string"/);
  const { DEFAULT_ROLES } = await import("../src/work.js");
  assert.ok(DEFAULT_ROLES.includes("Browser work"));
  const { GUIDE } = await import("../src/guide.js");
  assert.match(GUIDE, /Browser work/);
  assert.match(GUIDE, /client/);
});
