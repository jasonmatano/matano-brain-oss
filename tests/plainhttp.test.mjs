// Plain http: Cloudflare answers on it unless the domain is told not to, so the Brain itself sends people to https.
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { world } from "./helpers/d1.mjs";

const at = (url, init, origin = "https://brain.acme.test") => worker.fetch(new Request(url, { redirect: "manual", ...init }), { ...world().env, BRAIN_ORIGIN: origin });

test("a page asked for over http moves to the same address on https", async () => {
  for (const method of ["GET", "HEAD"]) {
    const r = await at("http://brain.acme.test/cards/abc?x=1&next=//evil.example", { method });
    assert.equal(r.status, 301);
    assert.equal(r.headers.get("location"), "https://brain.acme.test/cards/abc?x=1&next=//evil.example");
  }
  assert.equal((await at("http://brain.acme.test//evil.example/a")).headers.get("location"), "https://brain.acme.test//evil.example/a");
});

test("a write or an assistant's call over http is refused, not sent on", async () => {
  for (const path of ["/mcp", "/api/cards", "/auth/start-form"]) {
    const r = await at("http://brain.acme.test" + path, { method: "POST", body: "{}", headers: { authorization: "Bearer x" } });
    assert.equal(r.status, 403, path);
    assert.equal(r.headers.get("location"), null);
    assert.match((await r.json()).error, /https:\/\/brain\.acme\.test/);
  }
});

test("https is answered as before, and so is an install that is itself on http", async () => {
  assert.equal((await at("https://brain.acme.test/version")).status, 200);
  assert.equal((await at("http://localhost:8787/version", {}, "http://localhost:8787")).status, 200);
});
