// The settings checker and the install guide (project afec3d3d): the mistakes a person makes are named before a deploy,
// and the guide's commands, settings and links are real ones.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { check, readSettings } from "../scripts/check-settings.mjs";

const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const example = read("wrangler.example.toml");
const fill = (over = {}) => {
  const v = { database_id: "01234567-89ab-cdef-0123-456789abcdef", BRAIN_ORIGIN: "https://brain.sam.workers.dev", FIRST_WORKSPACE: "acme", FIRST_WORKSPACE_NAME: "Acme Co",
    FIRST_OWNER: "sam@acme.test", MAIL_FROM: "Brain <onboarding@resend.dev>", ...over };
  return Object.entries(v).reduce((t, [k, x]) => {
    const re = new RegExp(`^(# )?${k} = ".*"$`, "m");
    assert.match(t, re, `${k} is not in the example`);
    return t.replace(re, `${k} = "${x}"`);
  }, example);
};
const first = (over) => check(fill(over)).problems.map((p) => p.split(":")[0]);

test("the untouched example names every setting a person has to fill in, and a filled one is ready", () => {
  assert.deepEqual(check(example).problems.map((p) => p.split(":")[0]), ["database_id", "BRAIN_ORIGIN", "FIRST_WORKSPACE", "FIRST_WORKSPACE_NAME", "FIRST_OWNER", "MAIL_FROM"]);
  assert.deepEqual(check(fill()), { problems: [], secrets: ["RESEND_API_KEY"] });
});

test("each likely mistake is named on its own", () => {
  for (const v of ["http://brain.acme.test", "https://brain.acme.test/", "https://brain.acme.test/queue", "https://Brain.acme.test", "brain.acme.test", ""]) assert.deepEqual(first({ BRAIN_ORIGIN: v }), ["BRAIN_ORIGIN"], v);
  for (const v of ["Acme", "a", "acme co", "-acme", ""]) assert.deepEqual(first({ FIRST_WORKSPACE: v }), ["FIRST_WORKSPACE"], v);
  for (const v of ["sam", "sam@acme", "Sam <sam@acme.test>", ""]) assert.deepEqual(first({ FIRST_OWNER: v }), ["FIRST_OWNER"], v);
  assert.deepEqual(first({ database_id: "brain" }), ["database_id"]);
  const pasted = check(fill() + '\nRESEND_API_KEY = "oops-this-is-the-key"\n').problems;
  assert.equal(pasted.length, 1); assert.match(pasted[0], /^RESEND_API_KEY: take this out/); assert.doesNotMatch(pasted[0], /oops/, "the key was repeated on the screen");
});

test("Google or Cloudflare Access can stand in for mail, and the secrets asked for match", () => {
  const none = { MAIL_FROM: "Brain <BRAIN@EXAMPLE.COM>" };
  assert.deepEqual(first(none), ["MAIL_FROM"]);
  assert.deepEqual(check(fill({ ...none, GOOGLE_CLIENT_ID: "123" })), { problems: [], secrets: ["GOOGLE_CLIENT_SECRET"] });
  assert.deepEqual(check(fill({ ...none, ACCESS_TEAM_DOMAIN: "acme.cloudflareaccess.com", ACCESS_AUD: "abc", ACCESS_TENANT: "acme" })), { problems: [], secrets: [] });
  assert.match(check(fill({ ...none, ACCESS_AUD: "abc" })).problems[0], /all three or none/);
  assert.deepEqual(first({ ACCESS_TEAM_DOMAIN: "acme.cloudflareaccess.com", ACCESS_AUD: "abc", ACCESS_TENANT: "other" }), ["ACCESS_TENANT"]);
});

test("settings behind a # or in another environment do not count", () => {
  assert.deepEqual(readSettings('# A = "1"\nB = "2"\n[env.staging.vars]\nB = "3"\n[[env.x.d1_databases]]\nC = "4"\n[vars]\nD = "5" # five'), { B: "2", D: "5" });
});

test("the guides name real settings, scripts and pages, and every link in them goes somewhere", () => {
  const slug = (h) => h.toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s/g, "-");
  const docs = ["README.md", ...readdirSync(new URL("../docs/", import.meta.url)).map((f) => "docs/" + f)];
  for (const f of docs) {
    const text = read(f), dir = f.includes("/") ? "docs/" : "";
    for (const [, to] of text.matchAll(/\]\((?!https?:)([^)]+)\)/g)) {
      const [file, anchor] = to.split("#"), at = file ? dir + file : f;
      assert.ok(existsSync(new URL("../" + at, import.meta.url)), `${f} links to ${to}`);
      if (anchor) assert.ok([...read(at).matchAll(/^#+ (.+)$/gm)].some((h) => slug(h[1]) === anchor), `${f} links to a heading that is not there: ${to}`);
    }
  }
  const guide = read("docs/install.md"), pkg = JSON.parse(read("package.json"));
  for (const [, name] of guide.matchAll(/^npm run (\S+)$/gm)) assert.ok(pkg.scripts[name], name);
  for (const [, k] of guide.matchAll(/^\| `([^`]+)` \|/gm)) assert.match(example, new RegExp(`^${k} = `, "m"), k);
  for (const [, k] of guide.matchAll(/secret put ([A-Z_]+)/g)) assert.match(example, new RegExp(`Secret: ${k}`), k);
  assert.match(example, /database_name = "brain"/); assert.match(guide, /d1 create brain\n/);
  assert.equal((example.match(/^# (\[\[r2_buckets\]\]|binding = "FILES"|bucket_name = "brain-uploads")$/gm) || []).length, 3);
});
