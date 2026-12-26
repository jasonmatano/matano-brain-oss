// The Worker: sign-in (src/auth.js) and the cards API over a tenant-bound
// database handle.
//
// The caller comes from the session cookie. devCaller() is for tests only: it
// answers nobody unless env.DEV_AUTH is "1", which wrangler.toml never sets
// (tests/http.test.mjs fails if it ever does).
import { findAsk } from "./asks.js";
import { writeNote, listNotes, relatedTo } from "./notes.js";
import { sendIdea, listIdeas, startIdea, linkIdeas } from "./ideas.js";
import { versionOf, sourceOf } from "./version.js";
import { readOnly } from "./readonly.js";
import { dbFor, TenantError, metered, meterOf } from "./db.js";
import { keepError, keepHeavy } from "./errors.js";
import { HttpError, listCards, getCard, createCard, updateCard, addNote, exportJson, exportMarkdown } from "./cards.js";
import { BOARD_HTML, BUILD, boardScript, CSP } from "./board.js";
import { readWatcherRequest, allowWatcher, watcherPage, watcherDone } from "./watchtoken.js";
import { listTokens, createToken, revokeToken, tokenCaller } from "./tokens.js";
import { protectedResource, serverMetadata, register, readAuthorize, approve, token as oauthToken, oauthCaller, consentPage, origin } from "./oauth.js";
import { googleReady, googleStart, googleFinish, clearStateCookie } from "./google.js";
import { signInPage } from "./signin.js";
import { accessReady, accessCaller, accessLogout } from "./access.js";
import { ICON_SVG, TOUCH_ICON_PNG, ICON_V } from "./icon.js";
import { mcp } from "./mcp.js";
import { askPerson, answerAsk, withdrawAsk, listAsks, resolveSite } from "./asks.js";
import { mergeRepos } from "./merge.js";
import { remember, recall, retire, knowledgeMarkdown } from "./knowledge.js";
import { searchLibrary, recordFix } from "./library.js";
import { recordChoice, learned, resetWord } from "./learn.js";
import { fileCapture, sortCapture } from "./capture.js";
import { putFile, putZip, ZIP_TYPES, readFile, fileHeaders, removeFile, attachToLine, cardFull, longNote } from "./files.js";
import { importCards } from "./importer.js";
import { wakeList, dormantAgents, agentTalk, todayActivity } from "./work.js";
import { syncClients, listClients, intake } from "./clients.js";
import { boardCards } from "./boardcache.js";
import { notePoll, watchStatus, WATCH_INSTANCE, askAboutChatCards } from "./watch.js";
import { failOver, handToBackup } from "./backup.js";
import { sweepUnasked } from "./unasked.js";
import { sweepOldAsks } from "./oldasks.js";
import { catchUpWorkLog, catchUpWeekLog } from "./worklog.js";
import { recap } from "./recap.js";
import { askBrain } from "./askbrain.js";
import { zoneOf } from "./zone.js";
import { sweepIdle, idleCardsCached } from "./idle.js";
import { pendCard, bringBackNow, returnDue, listPending } from "./pend.js";
import { getSettings, putSetting, listAgents, putAgent, removeAgent, dailySweep, listProjects, createProject, getProject, updateProject, proposePlan, approveProject, sendPlanBack } from "./work.js";
import { safeNext, startSignIn, finishSignIn, sessionCaller, signOut, sessionCookie, listMembers, putMember, resendMailer, COOKIE } from "./auth.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json", "cache-control": "no-store" },
});

/** Tests only: tenant and actor from headers, and only with DEV_AUTH. */
export function devCaller(request, env) {
  if (!env || env.DEV_AUTH !== "1") throw new HttpError(401, "sign in first");
  const tenant = request.headers.get("x-brain-tenant");
  const actor = request.headers.get("x-brain-actor");
  if (!tenant || !actor) throw new HttpError(401, "x-brain-tenant and x-brain-actor are required in development");
  return { tenant, actor, role: request.headers.get("x-brain-role") || "owner" };
}

/** A Bearer token first (an assistant), then Cloudflare Access when it is set up, else the session cookie (a person). */
async function defaultCaller(request, env, fetcher = fetch) {
  if (env && env.DEV_AUTH === "1") return devCaller(request, env);
  const token = await tokenCaller(request, env);
  if (token) return token;
  if (accessReady(env)) {
    try { return await accessCaller(request, env, fetcher); } catch (e) { if (!(e instanceof HttpError) || e.status !== 401) throw e; }
  }
  return sessionCaller(request, env);
}
/** A person at the browser: Access when it is set up, else the session cookie. Null when neither. */
async function personCaller(request, env, fetcher) {
  if (accessReady(env)) { try { return await accessCaller(request, env, fetcher); } catch (e) { if (!(e instanceof HttpError) || e.status !== 401) throw e; } }
  try { return await sessionCaller(request, env); } catch { return null; }
}
const loginPage = (env, extra = {}) => signInPage({ google: googleReady(env), workspace: env.FIRST_WORKSPACE, access: accessReady(env) ? accessLoginUrl(env) : null, ...extra });
const accessLoginUrl = (env) => { const host = new URL(env.BRAIN_ORIGIN || "https://invalid").host; return `/cdn-cgi/access/login/${host}`; };

/** The writer, as cards.js records it: a person signed in, or an assistant (a token, or an MCP connection acting for a person). */
export const actorOf = (who) => ({ name: who.actor, kind: who.kind || (who.role === "assistant" ? "assistant" : "person") });

/** What a token's scope reaches. A session has no scope and reaches everything its role does. */
function inScope(who, method, path) {
  if (!who.scope) return true;
  // The watcher's token: the wake check and nothing else.
  if (who.scope === "wake") return method === "GET" && path === "/api/wake";
  if (who.scope === "export") return method === "GET" && (path === "/api/export.json" || path === "/api/export.md");
  // A cards token reads and works on projects and reads the agents and the lists; it never manages agents or settings.
  if (method === "GET" && (path === "/api/agents" || path === "/api/talk" || path === "/api/today" || path === "/api/settings" || path === "/api/wake" || path === "/api/watch")) return true;
  // The CRM's token sends the enrolled clients and their key events (P88).
  if (path === "/api/clients" || path === "/api/intake" || path === "/api/notes" || (method === "GET" && path === "/api/recap") || path === "/api/ideas" || path.startsWith("/api/ideas/") || path === "/api/captures") return true;
  return path === "/api/me" || path.startsWith("/api/cards") || path.startsWith("/api/projects") || path.startsWith("/api/asks") || path.startsWith("/api/files") || path.startsWith("/api/knowledge") || path === "/api/library" || path.startsWith("/api/export.");
}

async function body(request) {
  try { return await request.json(); } catch { throw new HttpError(400, "send JSON"); }
}

const CORS_OPEN = { "access-control-allow-origin": "*", "access-control-expose-headers": "www-authenticate, mcp-session-id, mcp-protocol-version" };
const CORS_PREFLIGHT = { ...CORS_OPEN, "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id", "access-control-max-age": "86400" };

// What a person sees when the board could not open (P184): it says so plainly and tries again by itself.
const retryPage = (path) => `<!doctype html><meta http-equiv="refresh" content="3"><title>Opening the board</title><main style="font:16px system-ui;max-width:440px;margin:12vh auto;padding:0 16px"><h1>The board did not open</h1><p>Trying again in a few seconds.</p><p><a href="${path === "" ? "/" : path.replace(/[^\w/.-]/g, "")}">Try now</a></p></main>`;

// The sign-in page may send its form on to Google, and Chrome applies form-action to that redirect.
const SIGNIN_FORMS = "'self' https://accounts.google.com";

export async function handle(request, env, { caller = defaultCaller, send = resendMailer(env), fetcher = fetch } = {}) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  // The mark, for the browser tab and a phone's home screen. Public: it carries nothing of the board.
  // A link with ?v= the current fingerprint is kept a year; a bare or old address is rechecked within the hour.
  const iconCache = url.searchParams.get("v") === ICON_V ? "public, max-age=31536000, immutable" : "public, max-age=3600";
  if (request.method === "GET" && (path === "/icon.svg" || path === "/favicon.ico")) return new Response(ICON_SVG, { headers: { "content-type": "image/svg+xml", "cache-control": iconCache, "x-content-type-options": "nosniff" } });
  if (request.method === "GET" && path === "/version") return json(versionOf(env));
  if (request.method === "GET" && path === "/apple-touch-icon.png") return new Response(Uint8Array.from(atob(TOUCH_ICON_PNG), (c) => c.charCodeAt(0)), { headers: { "content-type": "image/png", "cache-control": iconCache, "x-content-type-options": "nosniff" } });
  if (request.method === "GET" && (path === "" || path === "/board.js" || /^\/(cards|projects)\/[^/]+$/.test(path) || /^\/roles\/[a-z-]+$/.test(path) || /^\/(board|queue|hub|inbox|ideas|notes|map|week|agents|projects|knowledge|library|clients|pending)$/.test(path) || /^\/lanes\/[a-z]+$/.test(path) || /^\/asks\/[^/]+$/.test(path))) {
    const page = path !== "/board.js";
    // Nothing of the board, not even its code, goes to somebody who is not signed in.
    let signedIn = true;
    let refused = null;
    // The check fails now and then on a fresh Worker (P184: the keys fetch or the member read), and a reload got
    // through. So it is tried a second time, and if that fails too the person gets a page that reloads itself.
    for (let tries = 2; tries > 0; tries--) {
      try { await caller(request, env, fetcher); break; } catch (e) {
        if (e instanceof HttpError && (e.status === 401 || e.status === 403)) { signedIn = false; if (e.status === 403) refused = e.message; break; }
        if (tries > 1) continue;
        await keepError(env, request, e);
        return htmlPage(retryPage(path), 503, "'none'");
      }
    }
    if (!signedIn) {
      if (!page) return json({ error: "sign in first" }, 401);
      return htmlPage(loginPage(env, { message: refused }), refused ? 403 : 200, SIGNIN_FORMS);
    }
    return new Response(page ? BOARD_HTML : SCRIPT, { headers: {
      "content-type": page ? "text/html; charset=utf-8" : "text/javascript; charset=utf-8",
      "content-security-policy": CSP, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex, nofollow", "cache-control": "no-cache",
    } });
  }
  // With Cloudflare Access in front, nobody signs in by an emailed link.
  if ((path === "/auth/start" || path === "/auth/start-form" || path === "/auth/verify") && accessReady(env)) return json({ error: "sign in with Google through the site's login" }, 410);
  if (path === "/auth/start" && request.method === "POST") {
    const b = await body(request);
    return json(await startSignIn(env, String(b.tenant || ""), b.email, { send }), 202);
  }
  if (path === "/auth/verify" && request.method === "GET") {
    const { cookie, maxAge } = await finishSignIn(env, url.searchParams.get("tenant") || "", url.searchParams.get("t"));
    const next = safeNext(url.searchParams.get("next")) || "/";
    return new Response(null, { status: 303, headers: { location: next, "set-cookie": sessionCookie(cookie, maxAge), "cache-control": "no-store" } });
  }
  if (path === "/auth/google" && request.method === "GET") {
    let start;
    try { start = await googleStart(env, url.searchParams.get("tenant"), url.searchParams.get("next")); } catch (e) {
      if (e instanceof HttpError) return htmlPage(signInPage({ google: googleReady(env), workspace: env.FIRST_WORKSPACE, next: url.searchParams.get("next"), message: e.message }), e.status, SIGNIN_FORMS);
      throw e;
    }
    return new Response(null, { status: 302, headers: { location: start.location, "set-cookie": start.cookie, "cache-control": "no-store" } });
  }
  if (path === "/auth/google/callback" && request.method === "GET") {
    let done;
    try { done = await googleFinish(env, request, url, fetcher); } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      const r = htmlPage(signInPage({ google: googleReady(env), workspace: env.FIRST_WORKSPACE, message: e.message }), e.status, SIGNIN_FORMS);
      r.headers.append("set-cookie", clearStateCookie());
      return r;
    }
    const h = new Headers({ location: done.next, "cache-control": "no-store" });
    h.append("set-cookie", sessionCookie(done.cookie, done.maxAge));
    h.append("set-cookie", clearStateCookie());
    return new Response(null, { status: 303, headers: h });
  }
  // MCP clients that run in a browser (Gemini) call discovery, registration, the token endpoint and /mcp across
  // origins (P97). These use bearer tokens, never cookies, so any origin may call them. The consent page is not one.
  const open = path.startsWith("/.well-known/") || path === "/oauth/register" || path === "/oauth/token" || path === "/mcp";
  if (open && request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_PREFLIGHT });
  const oauth = await oauthRoutes(request, env, url, path, send, fetcher);
  if (oauth) {
    if (!open) return oauth;
    const h = new Headers(oauth.headers);
    for (const [k, v] of Object.entries(CORS_OPEN)) h.set(k, v);
    return new Response(oauth.body, { status: oauth.status, statusText: oauth.statusText, headers: h });
  }
  if (!path.startsWith("/api/") && path !== "/auth/signout") {
    // A person never sees a raw JSON error (P104): a browser gets a page that leads back to the board.
    if (/text\/html/.test(request.headers.get("accept") || "")) return htmlPage(`<!doctype html><title>Page not found</title><main style="font:16px system-ui;max-width:440px;margin:12vh auto;padding:0 16px"><h1>Page not found</h1><p>There is no page at this address.</p><p><a href="/">Go to the board</a> or <a href="/queue">My queue</a>.</p></main>`, 404);
    return json({ error: "not found" }, 404);
  }
  // A write must be JSON. A cross-site form cannot send that without a preflight,
  // so a session cookie alone cannot be used to change anything from elsewhere.
  // The one exception is a file sent to a card: its body is the file. None of the types a file may be
  // (src/files.js) is one a form can send, so a cross-site page still needs a preflight this Worker never answers.
  const upload = request.method === "POST" && /^\/api\/cards\/[^/]+\/files$/.test(path);
  if (request.method !== "GET" && !upload && !/^application\/json\b/i.test(request.headers.get("content-type") || "")) {
    throw new HttpError(415, "send JSON");
  }
  const who = await caller(request, env, fetcher);
  if (!inScope(who, request.method, path)) throw new HttpError(403, "this token's scope does not reach that");
  if (path === "/auth/signout" && request.method === "POST") {
    if (who.access) return json({ logout: accessLogout(env) });
    if (!who.session) throw new HttpError(400, "a token is revoked by an owner, not signed out");
    await signOut(env, who);
    return new Response(null, { status: 204, headers: { "set-cookie": `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` } });
  }
  // READ_ONLY (src/readonly.js): refused here, before any route, so a new route is covered without asking. An owner can
  // still take a token back.
  const closed = readOnly(env);
  if (closed && request.method !== "GET" && !/^\/api\/tokens\/[^/]+\/revoke$/.test(path)) throw new HttpError(403, closed);
  const db = dbFor(env, who.tenant);
  if (!(await db.tenant())) throw new HttpError(404, "no such tenant");
  if (path === "/api/me" && request.method === "GET") {
    const t = await db.tenant();
    return json({ tenant: who.tenant, tenant_name: t.name, timezone: await zoneOf(db), email: who.actor, role: who.role, ...(closed ? { read_only: closed } : {}), ...(sourceOf(env) ? { source: sourceOf(env) } : {}), ...(env.SYNCRO_ORIGIN ? { tickets: "Syncro" } : {}), ...(who.access ? { logout: accessLogout(env) } : {}) });
  }
  const t = /^\/api\/tokens(?:\/([^/]+)\/revoke)?$/.exec(path);
  if (t) {
    if (who.role !== "owner") throw new HttpError(403, "only an owner manages tokens");
    if (!t[1] && request.method === "GET") return json({ tokens: await listTokens(db) });
    if (!t[1] && request.method === "POST") return json({ token: await createToken(db, who.actor, await body(request)) }, 201);
    if (t[1] && request.method === "POST") return json({ token: await revokeToken(db, who.actor, decodeURIComponent(t[1])) });
    return json({ error: "method not allowed" }, 405);
  }
  if (path === "/api/import" && request.method === "POST") {
    if (who.role !== "owner") throw new HttpError(403, "only an owner imports");
    return json(await importCards(db, who.actor, await body(request)));
  }
  if (path === "/api/members") {
    if (who.role !== "owner") throw new HttpError(403, "only an owner manages members");
    if (request.method === "GET") return json({ members: await listMembers(db) });
    if (request.method === "POST") return json({ member: await putMember(db, who.actor, await body(request)) }, 201);
    return json({ error: "method not allowed" }, 405);
  }

  if (path === "/api/wake" && request.method === "GET") {
    // The poll moves cards and writes logs, and nobody it wakes could do anything: a read only board has no news.
    if (closed) return json({ agents: [], unrouted: { count: 0, latest: "" }, dormant: [] });
    // An assistant's token polling this is the watcher: stamp it, so the board can tell when it stops.
    if (who.role === "assistant") {
      const instance = url.searchParams.get("instance");
      await notePoll(db, who.token || who.actor, url.searchParams.get("agents"), instance);
      // A watcher that does not name its copy is a version from before scripts/brain-watch.sh. It is still stamped,
      // so the board keeps saying it runs, but it gets no news: a second copy would nudge every session twice.
      if (!WATCH_INSTANCE.test(instance || "")) throw new HttpError(426, "this watcher is an old version: stop it and run scripts/brain-watch.sh, which keeps itself current");
      // Once a day, on whichever poll finds the last sweep over 24 hours old: agents dormant, retired or back.
      await dailySweep(db).catch((e) => console.log("dormant sweep failed: " + ((e && e.message) || e)));
      // Every poll: pending cards whose time has come go back to their lanes, so one is back within the poll interval.
      await returnDue(db).catch((e) => console.log("pending return failed: " + ((e && e.message) || e)));
      // Every poll: the oldest day of the last 30 that is over and has no Work log gets one (P186).
      const wrote = await catchUpWorkLog(env, db, { fetchFn: fetcher }).catch((e) => console.log("work log failed: " + ((e && e.message) || e)));
      // And, on a poll that wrote no day, the oldest finished week with no weekly recap gets one (P237).
      if (!wrote) await catchUpWeekLog(env, db, { fetchFn: fetcher }).catch((e) => console.log("week log failed: " + ((e && e.message) || e)));
      // The watcher's poll is the Brain's clock: about every five minutes it also asks the person to message any chat
      // session whose cards have sat for an hour. A failure here never stops the watcher getting its news.
      if (Date.now() % 300000 < 65000) {
        // Both read the wake list; it is built once for the two (P207), since each build scans every instruction line.
        const newest = async () => ((await db.first("SELECT MAX(id) AS id FROM events WHERE tenant_id = ?1")) || {}).id ?? 0;
        const before = await newest().catch(() => null);
        const wake = await wakeList(db).catch(() => null);
        await askAboutChatCards(db, Date.now(), wake).catch((e) => console.log("chat asks failed: " + ((e && e.message) || e)));
        // And hands the cards of a Claude session that went quiet to a live one with the same role (P72).
        await failOver(db, Date.now(), wake).catch((e) => console.log("failover failed: " + ((e && e.message) || e)));
        // And sends back any card that says it waits on the person with nothing in their queue (P74).
        await sweepUnasked(db).catch((e) => console.log("unasked sweep failed: " + ((e && e.message) || e)));
        // And nudges the owner of a card idle two hours, then hands it to the lead two hours later (card dc0f3ebb).
        await sweepOldAsks(db).catch((e) => console.log("old asks sweep failed: " + ((e && e.message) || e)));
        await sweepIdle(db).catch((e) => console.log("idle sweep failed: " + ((e && e.message) || e)));
        // P217: every write opens an event, so no new event means the sweeps changed nothing and the list still holds.
        // Building it again read the instruction lines a second time (51,026 rows on 10 Dec). Any write rebuilds it.
        if (wake && before !== null && (await newest().catch(() => null)) === before) {
          return json({ ...wake, dormant: await dormantAgents(db) });
        }
      }
    }
    // dormant: the agents the watcher may park (scripts/brain-watch.mjs, spin). Added here, not to wakeList, which backups read too.
    return json({ ...(await wakeList(db)), dormant: await dormantAgents(db) });
  }
  if (path === "/api/watch" && request.method === "GET") return json(await watchStatus(db));
  if (path === "/api/clients") {
    if (request.method === "GET") return json({ clients: await listClients(db) });
    if (request.method !== "PUT") throw new HttpError(405, "GET or PUT");
    if (who.role !== "owner" && actorOf(who).kind !== "assistant") throw new HttpError(403, "the CRM or an owner sends the client list");
    return json(await syncClients(db, actorOf(who), (await body(request)).clients));
  }
  if (path === "/api/intake" && request.method === "POST") return json(await intake(db, actorOf(who), await body(request)), 201);
  if (path === "/api/talk" && request.method === "GET") return json({ talk: await agentTalk(db) });
  if (path === "/api/today" && request.method === "GET") return json({ today: await todayActivity(db) });
  // Ask the Brain (P220): a person's status question, answered by Claude from the board. Assistants read the board
  // themselves, so a token is refused here and cannot spend on it.
  if (path === "/api/ask" && request.method === "POST") {
    if (who.role === "assistant" || who.scope) throw new HttpError(403, "Ask Matano Brain is for a person at the board");
    return json(await askBrain(env, db, (await body(request)).q, { fetchFn: fetcher }));
  }
  // The second brain (P112): daily notes and ideas with agent feedback.
  if (path === "/api/recap" && request.method === "GET") return json(await recap(db, { period: url.searchParams.get("period") || "week", date: url.searchParams.get("date") || undefined }));
  if (path === "/api/notes" && request.method === "GET") { const p = url.searchParams; return json({ notes: await listNotes(db, { q: p.get("q") || undefined, kind: p.get("kind") || undefined, day: p.get("day") || undefined }) }); }
  if (path === "/api/notes" && request.method === "POST") return json({ note: await writeNote(db, actorOf(who), await body(request)) }, 201);
  if (path === "/api/ideas" && request.method === "GET") return json({ ideas: await listIdeas(db) });
  const si = /^\/api\/ideas\/([^/]+)\/start$/.exec(path);
  if (si && request.method === "POST") return json(await startIdea(db, actorOf(who), decodeURIComponent(si[1])), 201);
  if (path === "/api/ideas" && request.method === "POST") return json({ idea: await sendIdea(db, actorOf(who), await body(request)) }, 201);
  const il = /^\/api\/ideas\/([^/]+)\/link$/.exec(path);
  if (il && request.method === "POST") return json(await linkIdeas(db, actorOf(who), decodeURIComponent(il[1]), (await body(request)).to));
  if (path === "/api/settings" && request.method === "GET") return json({ settings: await getSettings(db) });
  const st = /^\/api\/settings\/([a-z]+)$/.exec(path);
  if (st && request.method === "PUT") {
    if (who.role !== "owner") throw new HttpError(403, "only an owner changes the workspace's settings");
    return json({ settings: await putSetting(db, actorOf(who), st[1], (await body(request)).value) });
  }
  const ag = /^\/api\/agents(?:\/([^/]+)\/remove)?$/.exec(path);
  if (ag) {
    if (!ag[1] && request.method === "GET") return json({ agents: await listAgents(db, { includeDormant: url.searchParams.get("include_dormant") === "1" }) });
    if (who.role !== "owner") throw new HttpError(403, "only an owner manages agents");
    if (!ag[1] && request.method === "POST") return json({ agent: await putAgent(db, actorOf(who), await body(request)) }, 201);
    if (ag[1] && request.method === "POST") return json(await removeAgent(db, actorOf(who), decodeURIComponent(ag[1])));
    return json({ error: "method not allowed" }, 405);
  }
  const pr = /^\/api\/projects(?:\/([^/]+))?(?:\/(approve|plan|feedback))?$/.exec(path);
  if (pr) {
    const id = pr[1] ? decodeURIComponent(pr[1]) : null;
    if (!id && request.method === "GET") return json({ projects: await listProjects(db, { status: url.searchParams.get("status") || undefined }) });
    if (!id && request.method === "POST") return json({ project: await createProject(db, actorOf(who), await body(request)) }, 201);
    if (id && !pr[2] && request.method === "GET") return json({ project: await getProject(db, id) });
    if (id && !pr[2] && request.method === "PATCH") { const b = await body(request); return json({ project: await updateProject(db, actorOf(who), id, b.if_version, b.patch) }); }
    if (id && pr[2] === "plan" && request.method === "POST") { const b = await body(request); return json({ project: await proposePlan(db, actorOf(who), id, b.if_version, b) }); }
    if (id && pr[2] === "feedback" && request.method === "POST") { const b = await body(request); return json({ project: await sendPlanBack(db, actorOf(who), id, b.if_version, b.text) }); }
    if (id && pr[2] === "approve" && request.method === "POST") return json({ project: await approveProject(db, actorOf(who), id, (await body(request)).if_version) });
    return json({ error: "method not allowed" }, 405);
  }

  const cf = /^\/api\/cards\/([^/]+)\/files$/.exec(path);
  if (cf && request.method === "POST") {
    const len = Number.parseInt(request.headers.get("content-length") || "", 10);
    const kind = String(request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (ZIP_TYPES.has(kind)) return json(await putZip(db, env, actorOf(who), decodeURIComponent(cf[1]), { name: url.searchParams.get("name"), size: len, body: request.body }), 201);
    return json({ file: await putFile(db, env, actorOf(who), decodeURIComponent(cf[1]), { name: url.searchParams.get("name"), type: request.headers.get("content-type"), size: len, body: request.body }) }, 201);
  }
  const fl = /^\/api\/files\/([^/]+)(\/remove)?$/.exec(path);
  if (fl && !fl[2] && request.method === "GET") {
    const got = await readFile(db, env, decodeURIComponent(fl[1]), request.headers.get("range"));
    return new Response(got.body, { status: got.range ? 206 : 200, headers: fileHeaders(got.file, got.range) });
  }
  if (fl && fl[2] && request.method === "POST") return json(await removeFile(db, env, actorOf(who), decodeURIComponent(fl[1])));
  if (path === "/api/library" && request.method === "GET") {
    const p = url.searchParams;
    return json(await searchLibrary(db, { q: p.get("q") || undefined, in: p.get("in") || undefined, kind: p.get("kind") || undefined, client: p.get("client") || undefined }));
  }
  if (path === "/api/learned" && request.method === "GET") return json({ words: await learned(db) });
  if (path === "/api/learned" && request.method === "POST") return json({ choice: await recordChoice(db, actorOf(who), await body(request)) }, 201);
  if (path === "/api/learned/reset" && request.method === "POST") return json(await resetWord(db, actorOf(who), (await body(request)).word));
  if (path === "/api/captures" && request.method === "POST") return json({ card: await fileCapture(db, actorOf(who), await body(request)) }, 201);
  const so = /^\/api\/cards\/([^/]+)\/sort$/.exec(path);
  if (so && request.method === "POST") return json({ card: await sortCapture(db, actorOf(who), decodeURIComponent(so[1]), await body(request)) });
  const fx = /^\/api\/cards\/([^/]+)\/fix$/.exec(path);
  if (fx && request.method === "POST") return json(await recordFix(db, actorOf(who), decodeURIComponent(fx[1]), await body(request)), 201);
  if (path === "/api/knowledge" && request.method === "GET") {
    const p = url.searchParams;
    return json({ knowledge: await recall(db, { q: p.get("q"), kind: p.get("kind") || undefined, topic: p.get("topic") || undefined, retired: p.get("retired") === "1" }) });
  }
  if (path === "/api/knowledge" && request.method === "POST") {
    // card_id ties the entry to the card it came from, as when an ask is sent back with "Make this a rule".
    const { card_id: from, ...entry } = (await body(request)) || {};
    if (from) await getCard(db, from);
    return json({ entry: await remember(db, actorOf(who), entry, from ? { card_id: from } : {}) }, 201);
  }
  if (path === "/api/knowledge.md" && request.method === "GET") return new Response(await knowledgeMarkdown(db), { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-store" } });
  const kn = /^\/api\/knowledge\/([^/]+)\/retire$/.exec(path);
  if (kn && request.method === "POST") return json(await retire(db, actorOf(who), decodeURIComponent(kn[1])));
  if (path === "/api/asks" && request.method === "GET") return json({ asks: await listAsks(db) });
  // P238: the CRM reports a site approved or sent back there, and the Brain closes that site's review asks.
  if (path === "/api/asks/site" && request.method === "POST") return json(await resolveSite(db, actorOf(who), await body(request)));
  const one = /^\/api\/asks\/([^/]+)$/.exec(path);
  if (one && request.method === "GET") return json({ ask: await findAsk(db, decodeURIComponent(one[1])) });
  const ak = /^\/api\/asks\/([^/]+)\/(answer|withdraw)$/.exec(path);
  if (ak && request.method === "POST") {
    const b = await body(request);
    return json(ak[2] === "answer" ? await answerAsk(db, actorOf(who), decodeURIComponent(ak[1]), b, { merge: { token: env.GITHUB_MERGE_TOKEN } }) : await withdrawAsk(db, actorOf(who), decodeURIComponent(ak[1])));
  }
  // Pending: a person's alone (src/pend.js). The list brings back anything already due first, so it never shows a
  // card whose time has passed while the watcher was not polling.
  if (path === "/api/pending" && request.method === "GET") { if (!closed) await returnDue(db); return json({ cards: await listPending(db) }); }
  const pd = /^\/api\/cards\/([^/]+)\/(pend|unpend)$/.exec(path);
  if (pd && request.method === "POST") {
    const b = await body(request), id = decodeURIComponent(pd[1]);
    return json({ card: pd[2] === "pend" ? await pendCard(db, actorOf(who), id, b.if_version, b.until) : await bringBackNow(db, actorOf(who), id) });
  }
  const rel = /^\/api\/cards\/([^/]+)\/related$/.exec(path);
  if (rel && request.method === "GET") return json(await relatedTo(db, decodeURIComponent(rel[1])));
  const hb = /^\/api\/cards\/([^/]+)\/backup$/.exec(path);
  if (hb && request.method === "POST") return json(await handToBackup(db, actorOf(who), decodeURIComponent(hb[1])));
  const ca = /^\/api\/cards\/([^/]+)\/asks$/.exec(path);
  if (ca && request.method === "POST") { const b = await body(request); return json(await askPerson(db, actorOf(who), decodeURIComponent(ca[1]), b.asks, { replaces: b.replaces || [], repos: mergeRepos(env), reply: b.reply ?? null }), 201); }

  const m = /^\/api\/cards(?:\/([^/]+))?(\/log)?$/.exec(path);
  if (m) {
    const id = m[1] ? decodeURIComponent(m[1]) : null;
    if (!id && request.method === "GET") {
      const p = url.searchParams;
      const limit = p.has("limit") ? Number.parseInt(p.get("limit"), 10) : undefined;
      const opts = { lane: p.get("lane"), area: p.get("area"), owner: p.get("owner"), client: p.get("client"), type: p.get("type") || undefined, q: p.get("q"), priority: p.get("priority"), stalled: p.get("stalled"), limit, slim: p.get("slim") === "1" };
      // Kept while nothing has been written (P197, src/boardcache.js): every open board asks for this every 30 seconds.
      return json({ cards: await boardCards(db, opts, async () => {
        const list = await listCards(db, opts);
        // idle_hours: its owner has written nothing for that long (src/idle.js), so the board counts it as idle, not working.
        const idle = await idleCardsCached(db);
        // talk: the newest open line one agent sent another on this card (P108), so the board shows agents talking.
        const talk = new Map((await agentTalk(db)).map((t) => [t.card_id, { from: t.from, to: t.to, at: t.at }]));
        // slim=1 (P144): the board's list leaves out each card's detail, which only a card's own page shows.
        return list.map(({ detail, ...rest }) => ({ ...rest, ...(opts.slim ? {} : { detail }), ...(idle.has(rest.id) ? { idle_hours: idle.get(rest.id) } : {}), ...(talk.has(rest.id) ? { talk: talk.get(rest.id) } : {}) }));
      }) });
    }
    if (!id && request.method === "POST") return json({ card: await createCard(db, actorOf(who), await body(request)) }, 201);
    if (id && !m[2] && request.method === "GET") return json({ card: await cardFull(db, id) });
    if (id && !m[2] && request.method === "PATCH") {
      const b = await body(request);
      return json({ card: await updateCard(db, actorOf(who), id, b.if_version, b.patch) });
    }
    if (id && m[2] && request.method === "POST") {
      const b = await body(request);
      const files = b.files === undefined ? [] : b.files;
      if (!Array.isArray(files)) throw new HttpError(400, "files is a list of file ids");
      // A photo can be the whole message.
      const words = typeof b.text === "string" && b.text.trim() ? b.text : files.length ? (files.length === 1 ? "Sent a file." : `Sent ${files.length} files.`) : b.text;
      const line = await longNote(db, env, actorOf(who), id, words, { kind: b.kind === undefined ? "note" : b.kind, to: b.to });
      if (files.length) await attachToLine(db, actorOf(who), line.card_id, line.id, files);
      return json(line, 201);
    }
    return json({ error: "method not allowed" }, 405);
  }
  if (path === "/api/export.json" && request.method === "GET") return json(await exportJson(db));
  if (path === "/api/export.md" && request.method === "GET") {
    return new Response(await exportMarkdown(db), { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-store" } });
  }
  return json({ error: "not found" }, 404);
}

const page = (html, status = 200, formAction = "'self'") => htmlPage(html, status, formAction);
function htmlPage(html, status, formAction) { return new Response(html, { status, headers: {
  // same-origin, not no-referrer: under no-referrer a browser sends `Origin: null` on the consent
  // form's POST, and the Origin check below would refuse every Allow. Cross-site, nothing is sent.
  "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "same-origin",
  "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'`,
} }); }

// client_secret_basic sends the client id (and secret) in an Authorization: Basic header, not the form (RFC 6749 2.3.1).
function withBasicClient(request, f) {
  const h = request.headers.get("authorization") || "";
  if (!/^Basic\s+/i.test(h) || f.get("client_id")) return f;
  try {
    const [id] = atob(h.replace(/^Basic\s+/i, "").trim()).split(":");
    if (id) f.set("client_id", decodeURIComponent(id));
  } catch { /* a malformed header leaves the form as it is */ }
  return f;
}

async function form(request) {
  if (!/^application\/x-www-form-urlencoded\b/i.test(request.headers.get("content-type") || "")) throw new HttpError(415, "send a form");
  return new URLSearchParams(await request.text());
}

/** An owner allows a watcher whose token was made on its own machine (src/watchtoken.js). Pages, not JSON. */
async function watcherRoute(request, env, url, fetcher) {
  try {
    const req = readWatcherRequest(url.searchParams);
    const who = await personCaller(request, env, fetcher);
    if (!who) return page(loginPage(env, { next: `/watcher/allow?${url.search.slice(1)}` }), 200, SIGNIN_FORMS);
    if (who.role !== "owner") throw new HttpError(403, "Only an owner of this board can allow a watcher.");
    if (request.method === "GET") return page(watcherPage(who, req, url.search.slice(1)));
    // As on the consent page: the Origin must be ours.
    const from = request.headers.get("origin");
    if (from && from !== origin(env)) throw new HttpError(403, "That came from another site.");
    if ((await form(request)).get("decision") !== "allow") return page(watcherDone("Not allowed", "Nothing was changed. The token on that machine does nothing."));
    const closed = readOnly(env);
    if (closed) throw new HttpError(403, closed);
    const db = dbFor(env, who.tenant);
    if (!(await db.tenant())) throw new HttpError(404, "There is no such board.");
    const r = await allowWatcher(db, who, req);
    return page(watcherDone("Watcher allowed", r.already ? `The watcher on ${req.machine} was already allowed. Nothing changed.` : `The watcher on ${req.machine} works from now on. To stop it, open Members on the board and press Revoke beside "Watcher on ${req.machine}".`));
  } catch (e) {
    if (e instanceof HttpError) return page(watcherDone("The watcher was not allowed", e.message), e.status);
    throw e;
  }
}

/** Discovery, registration, authorize, token and /mcp. Null when the path is none of them. */
async function oauthRoutes(request, env, url, path, send, fetcher = fetch) {
  const m = request.method;
  if (m === "GET" && path.startsWith("/.well-known/oauth-protected-resource")) return json(protectedResource(env));
  if (m === "GET" && (path === "/.well-known/oauth-authorization-server" || path === "/.well-known/openid-configuration")) return json(serverMetadata(env));
  if (m === "POST" && path === "/oauth/register") {
    try { return json(await register(await body(request), env), 201); } catch (e) { if (e instanceof HttpError) return json({ error: "invalid_client_metadata", error_description: e.message }, 400); throw e; }
  }
  if (m === "POST" && path === "/oauth/token") {
    const cors = { "access-control-allow-origin": "*" };
    try {
      return new Response(JSON.stringify(await oauthToken(env, withBasicClient(request, await form(request)))), { headers: { "content-type": "application/json", "cache-control": "no-store", ...cors } });
    } catch (e) {
      if (e instanceof HttpError) return new Response(JSON.stringify({ error: e.extra.error || "invalid_request", error_description: e.message }), { status: e.status === 415 ? 400 : e.status, headers: { "content-type": "application/json", "cache-control": "no-store", ...cors } });
      throw e;
    }
  }
  if (path === "/auth/start-form" && m === "POST") {
    const f = await form(request);
    await startSignIn(env, String(f.get("tenant") || ""), f.get("email"), { send, next: f.get("next") });
    return page("<!doctype html><title>Check your email</title><p style=\"font:15px system-ui;max-width:440px;margin:12vh auto\">If that address is on the board, a link is on its way. It brings you back to finish connecting.</p>");
  }
  if (path === "/oauth/authorize" && (m === "GET" || m === "POST")) {
    let req;
    try { req = await readAuthorize(url.searchParams, env); } catch (e) { if (e instanceof HttpError) return page(`<!doctype html><title>Cannot connect</title><p>${e.message.replace(/[<>&]/g, "")}</p>`, 400); throw e; }
    let who = null;
    who = await personCaller(request, env, fetcher);
    if (!who) return page(loginPage(env, { next: `/oauth/authorize?${url.search.slice(1)}` }), 200, SIGNIN_FORMS);
    const redirectOrigin = new URL(req.redirect).origin;
    // https: as well as the redirect's own origin: Chrome applies form-action to every hop after the POST, and some
    // clients' redirect addresses forward on (Gemini's goes through oauth-redirect.googleusercontent.com) (P99).
    // Loopback too: Cursor's web callback forwards to its app on http://localhost:8787 (P208, RFC 8252 section 7.3).
    if (m === "GET") return page(consentPage(who, req, url.search.slice(1)), 200, `'self' ${redirectOrigin} https: http://localhost:* http://127.0.0.1:*`);
    // The decision. Lax cookies are not sent on a cross-site POST, and the Origin must be ours.
    const from = request.headers.get("origin");
    if (from && from !== origin(env)) throw new HttpError(403, "that came from another site");
    const decision = (await form(request)).get("decision");
    let to;
    if (decision === "allow") to = await approve(env, who, req);
    else { const u = new URL(req.redirect); u.searchParams.set("error", "access_denied"); if (req.state) u.searchParams.set("state", req.state); to = u.toString(); }
    return new Response(null, { status: 302, headers: { location: to, "cache-control": "no-store" } });
  }
  if (path === "/watcher/allow" && (m === "GET" || m === "POST")) return watcherRoute(request, env, url, fetcher);
  if (path === "/mcp") {
    if (m !== "POST") return json({ error: "POST JSON-RPC here" }, 405);
    const who = (await oauthCaller(request, env)) || (await tokenCaller(request, env).catch(() => null));
    if (!who || who.scope !== "cards") {
      return new Response(JSON.stringify({ error: "invalid_token" }), { status: 401, headers: {
        "content-type": "application/json",
        "www-authenticate": `Bearer resource_metadata="${origin(env)}/.well-known/oauth-protected-resource"`,
      } });
    }
    const db = dbFor(env, who.tenant);
    if (!(await db.tenant())) throw new HttpError(404, "no such tenant");
    const rpc = await body(request);
    const meter = meterOf(env);
    if (meter && rpc && typeof rpc === "object") meter.label = String((rpc.method === "tools/call" && rpc.params && rpc.params.name) || rpc.method || "").slice(0, 60);
    const out = await mcp(db, who, rpc, env);
    return out === null ? new Response(null, { status: 202 }) : json(out);
  }
  return null;
}

/** handle(), with errors turned into answers. */
const SCRIPT = boardScript();
export async function respond(request, plainEnv, opts) {
  const t0 = Date.now();
  // Every handle this request makes counts the rows D1 read for it (P199); a heavy request is kept to be named.
  const env = metered(plainEnv);
  const r = await answer(request, env, opts);
  await keepHeavy(env, request, meterOf(env));
  // How long the Worker took, in the browser's Network panel (P130): tells a slow Worker from a slow page.
  if (new URL(request.url).pathname.startsWith("/api/")) {
    // Which build of the page this Worker serves (P193): an open tab running an older one offers to reload.
    try { r.headers.set("server-timing", `worker;dur=${Date.now() - t0}`); r.headers.set("x-brain-build", BUILD); }
    catch { const h = new Headers(r.headers); h.set("server-timing", `worker;dur=${Date.now() - t0}`); h.set("x-brain-build", BUILD); return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h }); }
  }
  return r;
}
async function answer(request, env, opts) {
  try {
    return await handle(request, env, opts);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
    // A tenant error is a bug in this code, never the caller's fault, and says nothing about other tenants.
    if (e instanceof TenantError) { console.error(e.message); await keepError(env, request, e); return json({ error: "internal error" }, 500); }
    console.error(String((e && e.stack) || e));
    await keepError(env, request, e);
    return json({ error: "internal error" }, 500);
  }
}

/**
 * What a request over plain http gets: a page is sent to the same address on https, and anything else is refused, since
 * its token or its text has already crossed the network in the open. Cloudflare serves both unless the domain says
 * otherwise. An install whose BRAIN_ORIGIN is itself http, as on a developer's machine, is left alone.
 */
export function overHttp(request, env) {
  const url = new URL(request.url);
  let to; try { to = new URL((env && env.BRAIN_ORIGIN) || ""); } catch { return null; }
  if (url.protocol !== "http:" || to.protocol !== "https:" || url.host !== to.host) return null;
  if (request.method !== "GET" && request.method !== "HEAD") return json({ error: `use ${to.origin}` }, 403);
  return new Response(null, { status: 301, headers: { location: to.origin + url.pathname + url.search } });
}

export default {
  fetch: (request, env) => overHttp(request, env) || respond(request, env),
};
