// A workspace has its own time zone (project afec3d3d). It used to be Eastern time, fixed in the code.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { tenantDb } from "../src/db.js";
import { createCard } from "../src/cards.js";
import { writeNote } from "../src/notes.js";
import { getSettings, putSetting, todayActivity } from "../src/work.js";
import { catchUpWorkLog } from "../src/worklog.js";
import { recap } from "../src/recap.js";
import { dayIn, isZone, startOfDay, zoneOf } from "../src/zone.js";
import { respond } from "../src/index.js";
import { world, seedAgents } from "./helpers/d1.mjs";

const person = { name: "owner@acme.test", kind: "person" };
const z = (ms) => new Date(ms).toISOString().slice(0, 16);
const refused = (status) => (e) => { assert.equal(e.status, status, e.message); return true; };

test("a day begins at its own midnight in any zone, through every kind of clock change", () => {
  assert.equal(z(startOfDay("UTC", "2026-12-03")), "2026-12-03T00:00");
  assert.equal(z(startOfDay("America/New_York", "2026-12-03")), "2026-12-03T05:00");
  assert.equal(z(startOfDay("America/New_York", "2026-03-08")), "2026-03-08T05:00", "the day clocks go forward");
  assert.equal(z(startOfDay("America/New_York", "2026-03-09")), "2026-03-09T04:00");
  assert.equal(z(startOfDay("America/New_York", "2026-11-01")), "2026-11-01T04:00", "the day clocks go back");
  assert.equal(z(startOfDay("America/New_York", "2026-11-02")), "2026-11-02T05:00");
  assert.equal(z(startOfDay("Asia/Kolkata", "2026-12-03")), "2026-12-02T18:30");
  assert.equal(z(startOfDay("Pacific/Kiritimati", "2026-12-03")), "2026-12-02T10:00", "14 hours ahead");
  // Santiago's clocks skip from midnight to 1 AM, so 6 September 2026 begins at 1 AM.
  assert.equal(z(startOfDay("America/Santiago", "2026-09-06")), "2026-09-06T04:00");
  // Havana's go from 1 AM back to midnight, so 1 November 2026 has two midnights and begins at the first.
  assert.equal(z(startOfDay("America/Havana", "2026-11-01")), "2026-11-01T04:00");
});

test("only a real zone name is a zone", () => {
  for (const ok of ["UTC", "America/New_York", "America/Argentina/Buenos_Aires"]) assert.equal(isZone(ok), true, ok);
  for (const no of ["", "Eastern", "Mars/Base", "+05:00", null, 5, ["UTC"]]) assert.equal(isZone(no), false, String(no));
});

test("the workspace that was here keeps Eastern time; one made later starts on UTC until its owner sets a zone", async () => {
  const { env } = world();
  const ours = tenantDb(env.DB, "northwind"), acme = tenantDb(env.DB, "acme");
  assert.equal(await zoneOf(ours), "America/New_York");
  assert.equal(await zoneOf(acme), "UTC");
  assert.equal((await putSetting(acme, person, "timezone", " Asia/Tokyo ")).timezone, "Asia/Tokyo");
  assert.equal(await zoneOf(acme), "Asia/Tokyo");
  assert.equal((await getSettings(ours)).timezone, "America/New_York", "another workspace is not touched");
  await assert.rejects(putSetting(acme, person, "timezone", "Eastern"), refused(400));
  await assert.rejects(putSetting(acme, person, "timezone", ["UTC"]), refused(400));
  assert.equal(await zoneOf(acme), "Asia/Tokyo", "a refused zone changes nothing");
});

test("only an owner sets the zone, and the page is told it with who is signed in", async () => {
  const { env } = world();
  const call = (path, role, method = "GET", value) => respond(new Request("https://brain.test" + path, { method,
    headers: { "x-brain-tenant": "acme", "x-brain-actor": "p@acme.test", "x-brain-role": role, "content-type": "application/json" },
    ...(method === "GET" ? {} : { body: JSON.stringify({ value }) }) }), env);
  assert.equal((await call("/api/settings/timezone", "member", "PUT", "Asia/Tokyo")).status, 403);
  assert.equal((await call("/api/settings/timezone", "owner", "PUT", "Asia/Tokyo")).status, 200);
  assert.equal((await (await call("/api/me", "member")).json()).timezone, "Asia/Tokyo");
});

test("today, notes, the recap and the Work log all follow the workspace's zone", async () => {
  const { d, env } = world();
  seedAgents(d, ["Builder"], "acme");
  const db = tenantDb(env.DB, "acme");
  await putSetting(db, person, "timezone", "Asia/Tokyo");
  const card = await createCard(db, person, { title: "Late work" });
  // 16:00 UTC on 2 December is 1 AM on the 3rd in Tokyo.
  d.prepare("UPDATE events SET at = '2026-12-02 16:00:00' WHERE card_id = ?").run(card.id);
  const now = Date.parse("2026-12-03T03:00:00Z");
  assert.deepEqual((await todayActivity(db, now)).map((t) => t.card_id), [card.id]);
  assert.deepEqual(await todayActivity(db, Date.parse("2026-12-03T16:00:00Z")), [], "the next day in Tokyo has begun");
  const r = await recap(db, { period: "day", now });
  assert.equal(r.today, "2026-12-03"); assert.deepEqual(r.cards.map((c) => c.id), [card.id]);
  const log = await catchUpWorkLog({}, db, { now: Date.parse("2026-12-03T16:00:00Z") });
  assert.equal(log.day, "2026-12-03"); assert.match(log.text, /Late work/);
  assert.equal((await writeNote(db, person, { text: "a note" })).day, dayIn("Asia/Tokyo"));
});

test("no zone is fixed in what the product says or does", () => {
  const dir = new URL("../src/", import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".js"))) {
    const code = readFileSync(new URL(f, dir), "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
    assert.doesNotMatch(code.replace("such as America/New_York", ""), /America\/New_York|\bEastern\b/, f);
  }
});
