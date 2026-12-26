// The first workspace of a new install.
//
// Sign-in only lets in an existing member, and only an owner adds members, so
// a new database needs one workspace and one owner from somewhere. They come
// from the install's own settings (plain vars, none secret):
//   FIRST_WORKSPACE       its id, a slug such as "acme"
//   FIRST_WORKSPACE_NAME  its name, optional
//   FIRST_OWNER           the owner's email address
//
// There is no page that offers an unclaimed board to whoever finds it. The
// workspace is made when FIRST_OWNER signs in to it, and only while it does not
// exist: afterwards the settings do nothing, so an owner who was removed or
// changed later is never put back.
const same = (v) => String(v || "").trim().toLowerCase();

/** Make the first workspace if this is its owner signing in and it is not there yet. True when it was made. */
export async function firstRun(env, db, email) {
  if (!env.FIRST_WORKSPACE || !env.FIRST_OWNER) return false;
  if (db.tenantId !== String(env.FIRST_WORKSPACE).trim() || same(email) !== same(env.FIRST_OWNER)) return false;
  if (await db.tenant()) return false;
  const name = String(env.FIRST_WORKSPACE_NAME || "").trim().slice(0, 120) || db.tenantId;
  await db.found(name, [
    ["INSERT OR IGNORE INTO members (tenant_id, email, role) VALUES (?1, ?2, 'owner')", same(email)],
    ["INSERT INTO auth_events (tenant_id, email, kind, state, why) VALUES (?1, ?2, 'member', 'done', 'first owner, from the install settings')", same(email)],
  ]);
  return true;
}
