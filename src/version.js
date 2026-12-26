// Which version this install runs, at GET /version, for whoever upgrades it to check that the upgrade arrived.
// Public: it names the version and nothing of the board. BUILD is optional and set at deploy, such as a commit id.
// tests/version.test.mjs keeps it the same as package.json.
// sourceOf: where people who use this board can get its source, as the license (AGPL-3.0) asks of a changed version.
export function sourceOf(env) { try { const u = new URL(env.SOURCE_URL); return u.protocol === "https:" && !u.username ? u.href : null; } catch { return null; } }
export const VERSION = "0.1.0";
export const versionOf = (env) => ({ version: VERSION, ...(env && /^[\w.-]{1,64}$/.test(env.BUILD || "") ? { build: env.BUILD } : {}) });
