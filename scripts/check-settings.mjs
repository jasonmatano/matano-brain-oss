// Reads wrangler.toml and names what a new install still has to fill in. It changes nothing and sends nothing.
//
//   npm run check
//
// It cannot see secrets, so it says which ones the settings call for.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The plain `KEY = "value"` lines outside an [env.*] section. Lines behind a # do not count. */
export function readSettings(text) {
  const out = {};
  let env = false;
  for (const raw of String(text).split("\n")) {
    const l = raw.trim();
    if (l.startsWith("[")) { env = /^\[+\s*env\./.test(l); continue; }
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*"([^"]*)"/.exec(l);
    if (m && !env) out[m[1]] = m[2].trim();
  }
  return out;
}

/** { problems, secrets }: what stops the install, and the secrets these settings need. */
export function check(text) {
  const s = readSettings(text), problems = [], secrets = [];
  const need = (ok, line) => { if (!ok) problems.push(line); };
  const mail = (v) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v || "") && !/@example\.com$/i.test(v);
  need(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s.database_id || ""), "database_id: put the id that `npx wrangler d1 create brain` printed");
  let origin = null;
  try { origin = new URL(s.BRAIN_ORIGIN); } catch { /* said below */ }
  need(origin && origin.protocol === "https:" && s.BRAIN_ORIGIN === origin.origin && !/(^|\.)example\.com$/.test(origin.hostname),
    "BRAIN_ORIGIN: put your board's address, lowercase, starting with https:// and with nothing after the domain, not even a slash");
  need(/^[a-z0-9][a-z0-9-]{1,62}$/.test(s.FIRST_WORKSPACE || ""), "FIRST_WORKSPACE: put a short id of lowercase letters, digits and hyphens, such as acme");
  need(s.FIRST_WORKSPACE_NAME !== "WORKSPACE NAME", "FIRST_WORKSPACE_NAME: put the name people see");
  need(mail(s.FIRST_OWNER), "FIRST_OWNER: put your own email address");
  const access = [s.ACCESS_TEAM_DOMAIN, s.ACCESS_AUD, s.ACCESS_TENANT];
  const from = (/<([^>]*)>\s*$/.exec(s.MAIL_FROM || "") || [null, s.MAIL_FROM])[1];
  if (access.some(Boolean)) {
    need(access.every(Boolean), "Cloudflare Access: ACCESS_TEAM_DOMAIN, ACCESS_AUD and ACCESS_TENANT go together; fill in all three or none");
    need(!s.ACCESS_TENANT || s.ACCESS_TENANT === s.FIRST_WORKSPACE, "ACCESS_TENANT: put the same id as FIRST_WORKSPACE");
  } else {
    if (s.GOOGLE_CLIENT_ID) secrets.push("GOOGLE_CLIENT_SECRET");
    if (mail(from)) secrets.push("RESEND_API_KEY");
    need(mail(from) || s.GOOGLE_CLIENT_ID, "MAIL_FROM: put the address that sends sign-in links, or set up another way to sign in");
  }
  for (const k of Object.keys(s)) if (/(KEY|SECRET|TOKEN)$/.test(k)) problems.push(`${k}: take this out of the file, make a new one where you got it, and set it with \`npx wrangler secret put ${k}\``);
  return { problems, secrets };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let text = null;
  try { text = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8"); } catch { /* said below */ }
  if (text === null) { console.error("There is no wrangler.toml yet. Copy it from the example: cp wrangler.example.toml wrangler.toml"); process.exit(1); }
  const { problems, secrets } = check(text);
  if (problems.length) { console.error("Still to fix in wrangler.toml:\n" + problems.map((p) => "- " + p).join("\n")); process.exit(1); }
  console.log("The settings are ready.");
  if (secrets.length) console.log("Each of these also has to be set once, if you have not yet:\n" + secrets.map((k) => `- npx wrangler secret put ${k}`).join("\n"));
}
