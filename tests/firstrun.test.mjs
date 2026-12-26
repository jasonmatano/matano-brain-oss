// A new install makes its first workspace and owner from its own settings, once, and only for that owner.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { respond } from "../src/index.js";
import { firstRun } from "../src/firstrun.js";
import { dbFor, forgetKept } from "../src/db.js";
import { database, d1 } from "./helpers/d1.mjs";

function install(over = {}) {
  forgetKept();
  const d = database({ fresh: true });
  const env = { DB: d1(d), BRAIN_ORIGIN: "https://brain.example.com", FIRST_WORKSPACE: "acme", FIRST_WORKSPACE_NAME: "Acme Co", FIRST_OWNER: "Owner@Example.com", ...over };
  const mail = [];
  const call = (path, { body, cookie } = {}) => respond(new Request("https://brain.example.com" + path, {
    method: body ? "POST" : "GET", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body),
  }), env, { send: async (m) => { mail.push(m); } });
  const start = (email, tenant = "acme") => call("/auth/start", { body: { tenant, email } });
  const rows = (t) => d.prepare(`SELECT * FROM ${t}`).all().map((r) => ({ ...r }));
  return { d, env, mail, call, start, rows };
}

test("the owner named in the settings signs in to an empty install, and the workspace is theirs", async () => {
  const w = install();
  assert.equal((await w.start("owner@example.com")).status, 202);
  assert.equal(w.mail.length, 1);
  const link = new URL(/https:\/\/\S+/.exec(w.mail[0].text)[0]);
  const r = await w.call(link.pathname + link.search);
  const cookie = `brain_session=${/brain_session=([^;]+)/.exec(r.headers.get("set-cookie"))[1]}`;
  assert.deepEqual(await (await w.call("/api/me", { cookie })).json(), { tenant: "acme", tenant_name: "Acme Co", timezone: "UTC", email: "owner@example.com", role: "owner" });
  assert.equal((await w.call("/api/cards", { cookie, body: { title: "First" } })).status, 201);
  assert.equal(w.rows("tenants").length, 1);
  assert.deepEqual(w.rows("members").map((m) => [m.tenant_id, m.email, m.role]), [["acme", "owner@example.com", "owner"]]);
  assert.match(w.rows("auth_events").find((e) => e.kind === "member").why, /first owner/);
});

test("nobody else can claim an empty install, and they cannot tell that it is empty", async () => {
  for (const [who, tenant, over] of [["stranger@example.com", "acme"], ["owner@example.com", "other"], ["owner@example.com", "acme", { FIRST_OWNER: "" }], ["owner@example.com", "acme", { FIRST_WORKSPACE: undefined }]]) {
    const w = install(over);
    const r = await w.start(who, tenant);
    assert.deepEqual([r.status, await r.json()], [202, { sent: true }]);
    assert.equal(w.mail.length, 0, who);
    assert.equal(w.rows("tenants").length + w.rows("members").length, 0, `${who} made a workspace`);
  }
});

test("once the workspace exists the settings do nothing: a removed owner stays removed", async () => {
  const w = install();
  await w.start("owner@example.com");
  w.d.exec("UPDATE members SET removed_at = datetime('now')");
  w.env.FIRST_WORKSPACE_NAME = "Renamed";
  await w.start("owner@example.com");
  assert.equal(w.mail.length, 1, "a removed owner was sent a second link");
  assert.equal(w.rows("tenants")[0].name, "Acme Co");
  assert.ok(w.rows("members")[0].removed_at);
  assert.equal(await firstRun(w.env, dbFor(w.env, "acme"), "owner@example.com"), false);
});

test("the workspace takes its id as a name when none is given, and the sign-in form fills it in", async () => {
  const w = install({ FIRST_WORKSPACE_NAME: undefined });
  await w.start("owner@example.com");
  assert.equal(w.rows("tenants")[0].name, "acme");
  assert.match(await (await w.call("/")).text(), /<input name="tenant" value="acme" required/);
  delete w.env.FIRST_WORKSPACE;
  assert.match(await (await w.call("/")).text(), /<input name="tenant" required/);
});

test("the example settings name everything a new install needs, and no secret", () => {
  const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
  const ex = read("wrangler.example.toml");
  for (const k of ["DB", "BRAIN_ORIGIN", "FIRST_WORKSPACE", "FIRST_OWNER", "MAIL_FROM"]) assert.match(ex, new RegExp(`^(binding = "${k}"|${k} = )`, "m"), k);
  assert.doesNotMatch(ex, /DEV_AUTH/i);
  assert.doesNotMatch(ex, /^\s*[A-Z_]*(KEY|SECRET|TOKEN)\s*=/m, "a secret belongs in wrangler secret put");
});
