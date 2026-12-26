// The board page: served without data, behind a CSP that refuses inline
// script, and writing API values only as text.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { respond } from "../src/index.js";
import { BOARD_JS, BOARD_HTML } from "../src/board.js";
import { LANES } from "../src/cards.js";
import { world } from "./helpers/d1.mjs";

test("signed out, the page is only a sign-in form: no board code, no data, no script at all", async () => {
  const { env, d } = world();
  delete env.DEV_AUTH;
  d.prepare("INSERT INTO cards (tenant_id, id, lane, title) VALUES ('northwind', 'c1', 'needs', 'Secret card')").run();
  for (const path of ["/", "/cards/c1"]) {
    const page = await respond(new Request(`https://brain.test${path}`), env);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /<h1>Sign in<\/h1>/);
    assert.doesNotMatch(html, /Secret card|board\.js|<script/i, path);
    assert.match(page.headers.get("content-security-policy"), /^default-src 'none';/);
    assert.doesNotMatch(page.headers.get("content-security-policy"), /script-src/);
  }
  const js = await respond(new Request("https://brain.test/board.js"), env);
  assert.equal(js.status, 401, "the board's code went to somebody signed out");
  assert.doesNotMatch(await js.text(), /function /);
});

test("signed in, the page and its script are served with a CSP, and the page carries no data", async () => {
  const { env, d } = world();
  d.prepare("INSERT INTO cards (tenant_id, id, lane, title) VALUES ('northwind', 'c1', 'needs', 'Secret card')").run();
  const as = { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com" } };
  const page = await respond(new Request("https://brain.test/", as), env);
  assert.equal(page.status, 200);
  const csp = page.headers.get("content-security-policy");
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
  assert.match(csp, /frame-ancestors 'none'/);
  const html = await page.text();
  assert.doesNotMatch(html, /Secret card/);
  assert.doesNotMatch(html, /<script>(?!<)/, "no inline script");
  const js = await respond(new Request("https://brain.test/board.js", as), env);
  assert.match(js.headers.get("content-type"), /javascript/);
  assert.equal(js.headers.get("x-content-type-options"), "nosniff");
});

test("API values reach the page as text only", () => {
  for (const [name, src] of [["board.js", BOARD_JS], ["page", BOARD_HTML]]) {
    assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, name);
  }
  // A link opens only http or https, so a card cannot carry a javascript: link.
  assert.match(BOARD_JS, /\/\^https\?:\/i\.test\(l\.url\)/);
  assert.match(BOARD_JS, /rel: "noopener noreferrer"/);
});

test("the script parses", () => {
  assert.doesNotThrow(() => new Function(BOARD_JS));
  assert.doesNotMatch(readFileSync(new URL("../src/board.js", import.meta.url), "utf8"), /[\u2013\u2014]/);
});

test("the owner import box always dry runs first and only imports from a button the dry run revealed", () => {
  const box = BOARD_JS.slice(BOARD_JS.indexOf("function importBox"));
  assert.ok(box.length > 200, "no import box");
  assert.ok(box.indexOf("dry_run: true") > 0 && box.indexOf("dry_run: true") < box.indexOf("dry_run: false"));
  assert.match(box, /if \(r\.ok && r\.data\.would_create > 0\)/);
  assert.match(box, /await sure\(/);
  assert.match(BOARD_JS, /p\.append\(importBox\(\)\);\n\}/, "the box is outside the owner-only panel");
});

test("Done and Parked start folded, a lane shows a dozen cards until asked for all, and the box at the top files into the inbox", () => {
  // Since P116 every lane but Needs you and Working starts folded (tests/quietlanes.test.mjs); Done and Parked still do.
  assert.match(BOARD_JS, /folded = store\.get\(FOLD_KEY, \{[^}]*parked: true, backlog: true, done: true \}\)/);
  assert.match(BOARD_JS, /const SHOW = 12;/);
  assert.match(BOARD_JS, /mine\.slice\(0, lim\)/);
  // Since P169 the box at the top of the Board is the shared capture box; a Problem with nobody named lands in the Inbox.
  assert.match(BOARD_JS, /lane: who \? "queued" : "inbox", priority: "high", type: "problem"/);
  // Every lane the server knows has a name on the page, and the page names no lane the server refuses.
  const onPage = [...BOARD_JS.matchAll(/\["([a-z]+)","[^"]+","[^"]+"\]/g)].map((m) => m[1]).sort();
  assert.deepEqual(onPage, [...LANES].sort());
});

test("my queue, agents and projects are addresses of the same page, and signed out they are only the sign-in form", async () => {
  const { env } = world();
  const as = { headers: { "x-brain-tenant": "northwind", "x-brain-actor": "sam@northwindit.com" } };
  for (const path of ["/queue", "/agents", "/projects", "/projects/abc"]) {
    const r = await respond(new Request(`https://brain.test${path}`, as), env);
    assert.equal(r.status, 200, path);
    assert.match(await r.text(), /<script src="\/board\.js"><\/script>/, path);
  }
  assert.equal((await respond(new Request("https://brain.test/projects/a/b", as), env)).status, 404);
  assert.equal((await respond(new Request("https://brain.test/settings", as), env)).status, 404);
  delete env.DEV_AUTH;
  for (const path of ["/queue", "/agents", "/projects", "/projects/abc"]) {
    const html = await (await respond(new Request(`https://brain.test${path}`), env)).text();
    assert.match(html, /<h1>Sign in<\/h1>/, path);
    assert.doesNotMatch(html, /board\.js|<script/i, path);
  }
});

test("only a person's own click approves a plan, and Done in the queue hands the card back with a word in the log", () => {
  const project = BOARD_JS.slice(BOARD_JS.indexOf("async function drawProject("));
  assert.match(project, /p\.status === "proposed"[\s\S]{0,1500}canEdit \? el\("p", \{\}, el\("button", \{ type: "button", text: "Approve the plan and start"/);
  const item = BOARD_JS.slice(BOARD_JS.indexOf("function queueItem("), BOARD_JS.indexOf("// Who the assistants are"));
  assert.match(item, /await change\(c\.id, c\.version, handedBack\(c, ""\)\)/);
  assert.match(item, /await say\("Done with my part\."/);
  assert.match(item, /kind: "instruction"/);
  // An ask is answered by the person's own click on one of its options, and the recommended one is the first.
  const ask = BOARD_JS.slice(BOARD_JS.indexOf("function askNode("), BOARD_JS.indexOf("function queueItem("));
  assert.match(ask, /onclick: \(\) => CHANGE\.test\(o\.label\) && !note\.value\.trim\(\) \? needWords\([^)]*\) : answer\(\{ choice: i \}, b\)/);
  assert.match(ask, /i === 0 \? el\("em", \{ text: "Recommended" \}\) : null/);
  assert.match(ask, /"\/api\/asks\/" \+ encodeURIComponent\(x\.id\) \+ "\/answer"/);
});

test("a file reaches the page as a picture, a player or a link from this site only, and a message carries the files sent with it", () => {
  const node = BOARD_JS.slice(BOARD_JS.indexOf("function fileNode("), BOARD_JS.indexOf("// ---- the board"));
  assert.match(node, /src: f\.url/);
  assert.doesNotMatch(node, /innerHTML|srcdoc|<iframe|object/);
  assert.match(node, /rel: "noopener noreferrer"/);
  const box = BOARD_JS.slice(BOARD_JS.indexOf("function messageBox("));
  assert.ok(box.indexOf("await uploadAll(current.id, pick.take(), pick)") > 0 && box.indexOf("await uploadAll(current.id, pick.take(), pick)") < box.indexOf("const body = { text: text.value, kind, files }"), "the line is sent before its files are up");
  assert.match(BOARD_JS, /headers: \{ "content-type": typeOf\(file\) \}, body: file/);
});

test("a card waiting on the person has its reply box under what it asks, and Done sends the reply before handing the card back", () => {
  assert.match(BOARD_JS, /canEdit \? \(c\.lane === "needs" \? replyBox\(\) : messageBox\(\)\) : null/);
  const box = BOARD_JS.slice(BOARD_JS.indexOf("function replyBox("), BOARD_JS.indexOf("// One way to talk back."));
  const sent = box.indexOf('kind: "instruction", files'), moved = box.indexOf("handedBack(now, text.value.trim())");
  assert.ok(sent > 0 && moved > sent, "the card is handed back before the reply is on it");
  assert.match(box, /if \(!r\.ok\) \{[^}]*return toast/, "a reply that failed to send still handed the card back");
});

test("a step can be marked done, done with a result kept on it, or questioned, and a question hands the card back", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf('const DONE_STEP = "Done: step "'), BOARD_JS.indexOf("// Blank lines make paragraphs"));
  assert.match(fn, /const doneLine = \(num, of, step, result, askId\) => DONE_STEP \+ num \+ " of " \+ of \+ \(askId \? " \(ask " \+ askId\.slice\(0, 8\) \+ "\)" : ""\) \+ ": " \+ step \+ \(result \? RESULT \+ result : ""\);/);
  // Done and a result are notes: the person's own progress, nobody is told.
  assert.match(fn, /say\(doneLine\(num, of, step, "", askId\), "note"\)/, "a step marked done lands in the assistants' inbox as if it were an instruction");
  assert.match(fn, /const said = res\.text\.value\.trim\(\) \|\| "See the attached file\.";/);
  assert.match(fn, /say\(doneLine\(num, of, step, said, askId\), "note", files\)/);
  // A question is an instruction, and it takes the card with it.
  const q = fn.slice(fn.indexOf("ask.send.addEventListener"), fn.indexOf("const open = "));
  const sent = q.indexOf('"instruction", files'), handed = q.indexOf("await change(now.id, now.version, handedBack(now,");
  assert.ok(sent > 0 && handed > sent, "the card is handed back before the question is on it");
  assert.match(q, /go\(next \? "\/cards\/" \+ encodeURIComponent\(next\.id\) : "\/queue"\);/);
  assert.doesNotMatch(fn, /stepKey|slice\(0, 70\)/, "the step is cut short in the log");
  assert.match(fn, /if \(l\.actor_kind !== "person" \|\| !l\.text\.startsWith\(DONE_STEP\)\) continue;/);
  assert.doesNotMatch(fn, /innerHTML/);
  assert.match(BOARD_JS, /ol\.append\(mine \? stepRow\(mine, it, i \+ 1, steps\.length, done, x\.full \? after : undefined, x\.id\)/);
  assert.match(BOARD_JS, /\(c\.asks \|\| \[\]\)\.some\(\(x\) => x\.state === "open"\) \? null : richField\("action"/);
});

test("lettered lines are parts of the step above them, and a result is read back from the step's Done line", () => {
  const src = BOARD_JS.slice(BOARD_JS.indexOf('const DONE_STEP = "Done: step "'), BOARD_JS.indexOf("function stepRow("));
  const { groupSteps, doneSteps, doneLine } = new Function("const STEP_HEAD = /^[A-Z]{2,}\\b(?![a-z])/;" + src + "; return { groupSteps, doneSteps, doneLine };")();
  const items = groupSteps(["Look at staging", "If it looks right, launch:", "a. Run make promote", "b. Add the custom domain", "After launch: submit the sitemap"]);
  assert.deepEqual(items.map((x) => [x.text, x.subs.length]), [["Look at staging", 0], ["If it looks right, launch:", 2], ["After launch: submit the sitemap", 0]]);
  // A lettered line with nothing above it is its own step.
  assert.equal(groupSteps(["a. First thing"]).length, 1);
  const log = [
    { actor_kind: "person", text: doneLine(1, 3, "Look at staging") },
    { actor_kind: "person", text: doneLine(2, 3, "If it looks right, launch:", "deploy green, run 4411") },
    { actor_kind: "assistant", text: doneLine(3, 3, "After launch: submit the sitemap") },
  ];
  const done = doneSteps({ log });
  assert.deepEqual([...done], [["Look at staging", ""], ["If it looks right, launch:", "deploy green, run 4411"]]);
});

test("a step done for an earlier ask does not show as done on a new ask with the same words; its old result goes too", () => {
  // 26 Nov, card 85e9370e: Host-Web re-asked with step 1 "Open https://staging.northwindit.com/check/" and step 6 unchanged,
  // and Sam's results from the earlier round showed on the new ask, struck through as done.
  const src = BOARD_JS.slice(BOARD_JS.indexOf('const DONE_STEP = "Done: step "'), BOARD_JS.indexOf("function stepRow("));
  const { doneSteps, doneLine } = new Function("const STEP_HEAD = /^[A-Z]{2,}\\b(?![a-z])/;" + src + "; return { doneSteps, doneLine };")();
  const log = [
    { actor_kind: "person", at: "2026-11-26 14:00:00", text: doneLine(1, 6, "Open https://staging.northwindit.com/check/", "still a little too clunky") },
    { actor_kind: "person", at: "2026-11-26 15:30:00", text: doneLine(2, 6, "Press Run my free check.") },
  ];
  assert.deepEqual([...doneSteps({ log }, "2026-11-26 15:00:00")], [["Press Run my free check.", ""]]);
  assert.equal(doneSteps({ log }).size, 2, "with no start time every line still counts");
  // The callers pass the ask's time, and for the card's own steps the time its next step last changed.
  assert.match(BOARD_JS, /\(mine\.doneMaps\[x\.id\] = doneSteps\(mine, x\.asked_at, x\.id\)\)/);
  assert.match(BOARD_JS, /done = doneSteps\(c, actionSince\(c\)\)/);
});

test("an open card reads itself again and redraws when it changed, but not under the person's hands", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("async function freshen("), BOARD_JS.indexOf("function drawPage("));
  assert.match(fn, /\(stamp\(data\.card\) === stamp\(current\) && rosterStamp\(\) === was\)\) return;/, "an agent that checked in since the page opened still reads as never seen");
  assert.match(fn, /Promise\.all\(\[api\("\/api\/cards\/" \+ encodeURIComponent\(id\)\), loadRoster\(\)\]\)/);
  assert.ok(fn.indexOf("if (writing())") > 0 && fn.indexOf("if (writing())") < fn.indexOf("drawPage()"), "the page is redrawn while the person is typing");
  assert.match(fn, /setInterval\(freshen, 20000\)/);
});

test("an assistant's line names the assistant and the account it ran as, and the read-only note shows only to somebody who cannot edit", () => {
  const fn = new Function(BOARD_JS.slice(BOARD_JS.indexOf("const BOTS = "), BOARD_JS.indexOf("// A square badge for an assistant")) + "; return botOf;")();
  assert.deepEqual(fn("sam@northwindit.com via Claude"), { account: "sam@northwindit.com", name: "Claude", mark: "✳", color: "#C8643C" });
  assert.deepEqual([fn("a via b via Codex").account, fn("a via b via Codex").name], ["a via b", "Codex"]);
  assert.deepEqual([fn("bot@x.test").name, fn("bot@x.test").account], ["Assistant", "bot@x.test"]);
  assert.equal(fn("j@x.test via Some Other Client").name, "Some Other Client");
  assert.match(BOARD_JS, /bot \? botBadge\(bot\) : avatar\(l\.actor\)/);
  assert.match(BOARD_JS, /if \(!canEdit\) right\.append\(el\("p", \{ class: "ro", text: "You can read this card\./);
});

test("the work log shows the newest line first, with the box to write in above it", () => {
  const page = BOARD_JS.slice(BOARD_JS.indexOf('el("h2", { text: "Work log" })'), BOARD_JS.indexOf("// A long text field shown formatted"));
  assert.match(page, /const lines = \(c\.log \|\| \[\]\)\.slice\(\)\.reverse\(\);/);
  // A folded run keeps its newest line showing, above the lines it hides.
  assert.match(page, /log\.append\(line\(lines\[i\]\), el\("li", \{\}, el\("details"/);
  // The box to write in is no longer in the log's pane at all: it sits under the next step, above everything.
  assert.doesNotMatch(page, /messageBox|replyBox/);
});

test("handing a card back clears what it waited on, puts the person's answer in the next step, and opens the next card waiting on them", () => {
  assert.match(BOARD_JS, /\? \{ lane: "progress", waiting: null, action: asked \? "The person asked: " \+ said\.slice\(0, 400\)/);
  assert.match(BOARD_JS, /: \(said \? "The person answered: " \+ said\.slice\(0, 400\)/);
  assert.match(BOARD_JS, /: \{ lane: "queued", waiting: null \};/);
  const box = BOARD_JS.slice(BOARD_JS.indexOf("function replyBox("), BOARD_JS.indexOf("// One way to talk back."));
  const read = box.indexOf("const next = nextMine(c.id);"), moved = box.indexOf("await change(now.id");
  assert.ok(read > 0 && read < moved, "the next card is looked up after this one has left the lane");
  assert.match(box, /return go\(next \? "\/cards\/" \+ encodeURIComponent\(next\.id\) : "\/queue"\);/);
  assert.doesNotMatch(BOARD_JS, /Pick this back up/);
});

test("a card's owner is picked from the agents on the board, other names already on cards, or a typed name, and saves at once", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function ownerField("), BOARD_JS.indexOf("async function openPage("));
  // A type-to-search picker since P110: every agent with its roles, then other names on cards; any name can be typed.
  // Since P151 the list is the Brain's own (combo), not the browser's datalist.
  assert.match(fn, /roster\.map\(\(a\) => \(\{ value: a\.name, label: \(a\.name === c\.owner \? "Holds this card . " : ""\) \+ agentLabel\(a\) \}\)\)/);
  assert.match(fn, /filter\(\(n\) => n && !agents\.includes\(n\)\)/, "an agent is listed twice");
  assert.match(fn, /wrap\.append\(combo\(input, \(\) => opts\)\)/);
  assert.match(fn, /input\.addEventListener\("change", \(\) => assign\(input\)\)/, "it saves when a name is picked");
  // Giving away a card in Working does not start the new owner's work.
  assert.match(fn, /c\.lane === "progress" \? \{ owner: name, lane: "queued" \} : \{ owner: name \}/);
  assert.match(fn, /if \(!canEdit\) \{ const ro = typed\(\); ro\.readOnly = true;/, "a viewer can change the owner");
  assert.match(BOARD_JS, /ownerField\(c, canEdit\), backupButton\(c, canEdit\), field\("waiting"/);
  assert.doesNotMatch(fn, /innerHTML/);
});

test("a message from a card goes to one named agent, the card's owner first and coordinators next, and the next step says whose it is", () => {
  const box = BOARD_JS.slice(BOARD_JS.indexOf("function sendTo("), BOARD_JS.indexOf("// ---- my queue, agents, projects"));
  assert.match(box, /const names = \[c\.owner\]\.concat\(roster\.filter\(lead\)\.map\(\(a\) => a\.name\), roster\.filter\(\(a\) => !lead\(a\)\)/);
  assert.match(box, /if \(kind === "instruction" && to\.value\.trim\(\)\) body\.to = to\.value\.trim\(\);/, "a note is addressed to an agent");
  assert.match(BOARD_JS, /c\.owner \? "Next step, for " \+ c\.owner : "Next step"/);
  assert.match(BOARD_JS, /text: "to " \+ \(l\.to \|\| "the assistants"\)/);
  assert.doesNotMatch(BOARD_JS, /Send to Main|const ASSISTANT/);
});

test("Get clients lists every card about winning work, by area or by role, with its result line and whether it waits on the person", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("const GROWTH_AREA"), BOARD_JS.indexOf("// Who the assistants are"));
  assert.match(fn, /const isGrowth = \(c\) => GROWTH_AREA\.test\(c\.area \|\| ""\) \|\| GROWTH_ROLES\.includes\(c\.role \|\| ""\);/);
  const re = new Function("return " + fn.slice(fn.indexOf("/"), fn.indexOf(";")))();
  for (const yes of ["Marketing", "Outreach", "Sales", "OpenSEO", "Google Ads", "Funnels"]) assert.ok(re.test(yes), yes);
  for (const no of ["Infra", "CRM", "Northwind IT", "Gallery Site", "Roads"]) assert.ok(!re.test(no), no);
  assert.match(fn, /c\.summary \? el\("div", \{ class: "gres", text: c\.summary \}\)/);
  assert.doesNotMatch(fn, /innerHTML/);
  assert.match(BOARD_JS, /if \(v === "clients"\) return drawClients\(\);/);
});

test("answering the last ask on a card's page opens the next card waiting on the person, through the page's own go", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function askNode("), BOARD_JS.indexOf("function queueItem("));
  assert.match(fn, /if \(r\.data\.open_on_card\) \{ toast\(\(body\.rule \? "Answered, and saved as a rule\. " : "Answered\. "\) \+ r\.data\.open_on_card \+ " more on this card\."\); return after\(\); \}/);
  assert.match(fn, /const next = nextMine\(x\.card_id\);/);
  assert.match(fn, /go\(next \? "\/cards\/" \+ encodeURIComponent\(next\.id\) : "\/queue"\);/);
  // Nothing inside a box may be named go: that name is the page's navigation.
  assert.doesNotMatch(BOARD_JS, /\n  const go = /);
});

test("a problem with the board is reported from any page: a card with the words, the page, and the agent picked to fix it", () => {
  // Since P153 the problem is one choice in the shared capture box (captureBox), opened from "Idea or problem".
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function captureBox("), BOARD_JS.indexOf("function quickCapture("));
  assert.match(fn, /const body = \{ title: "Board problem: " \+ first, lane: "queued", priority: "high", area: "Board", role: "Engineer",/);
  assert.match(fn, /Reported from: " \+ location\.pathname/);
  assert.match(fn, /if \(who\) body\.owner = who;/);
  // The card exists before its screenshots go up, so a failed upload never loses the report.
  assert.ok(fn.indexOf('await api("/api/cards", { method: "POST", body })') < fn.indexOf("await uploadAll(out.cardId"));
  assert.doesNotMatch(fn, /innerHTML/);
  assert.match(BOARD_JS.slice(BOARD_JS.indexOf("async function reportIssue(")), /captureBox\(\{ plain: true/);
  assert.match(BOARD_HTML, /id="issue-btn"/);
});

test("every step on a card the person can edit takes a comment, and only on a card waiting on them does a question hand it back", () => {
  assert.match(BOARD_JS, /canEdit \? drawMySteps : drawSteps, "yourstep"/);
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function stepRow("), BOARD_JS.indexOf("function drawMySteps("));
  assert.match(fn, /const mine = c\.lane === "needs";/);
  const stays = fn.indexOf("if (!mine) {"), hands = fn.indexOf("await change(now.id, now.version, handedBack(now,");
  assert.ok(stays > 0 && stays < hands, "a comment on a card the owner holds hands the card back");
  assert.match(fn, /\(mine \? "Question on step " : "About step "\) \+ num \+ " of " \+ of/);
});

test("voice is the browser's own: dictation goes into the box and waits for Send, and only an assistant's new line is read out", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("// ---- voice"), BOARD_JS.indexOf("function help("));
  assert.match(fn, /const Hear = window\.SpeechRecognition \|\| window\.webkitSpeechRecognition \|\| null;/);
  // Dictation only fills the box: nothing in the voice code posts anything.
  assert.doesNotMatch(fn, /api\(|fetch\(|\.click\(\)|requestSubmit/);
  assert.match(fn, /box\.value = before \+ words\.trim\(\);/);
  assert.match(fn, /if \(!voiceOn \|\| !window\.speechSynthesis \|\| !text\) return;/, "replies are read out with voice off");
  assert.match(BOARD_JS, /if \(!seen\.has\(l\.id\) && l\.actor_kind === "assistant"\)/);
  assert.match(BOARD_HTML, /id="voice-btn"/);
  assert.match(BOARD_HTML, /id="talk" type="button" hidden/);
});

test("a card nobody has picked up offers the one line to paste into that agent's chat", () => {
  assert.match(BOARD_JS, /c\.pickup\.seen_since_assigned \? null : el\("button", \{ type: "button", class: "ghost dark small listen", text: "Copy the line to wake it"/);
  assert.match(BOARD_JS, /"Check in to the Brain as " \+ c\.pickup\.assigned_to \+ " now\. A card is assigned to you: "/);
});

test("a card its owner has seen and left in Ready has one button that tells the owner to start", () => {
  assert.match(BOARD_JS, /c\.pickup\.seen_since_assigned && canEdit \? el\("button", \{ type: "button", class: "ghost dark small listen", text: "Tell " \+ c\.pickup\.assigned_to \+ " to start"/);
  assert.match(BOARD_JS, /body: \{ kind: "instruction", to: c\.pickup\.assigned_to, text: "Start this now and move it to Working\./);
});

test("an ask can be dropped by the person, and asks no longer open are folded under the open ones, struck through when taken back", () => {
  assert.match(BOARD_JS, /"\/api\/asks\/" \+ encodeURIComponent\(x\.id\) \+ "\/withdraw"/);
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function earlierAsks("), BOARD_JS.indexOf("function askNode("));
  assert.match(fn, /x\.state === "withdrawn" \? "gone" : ""/);
  assert.match(BOARD_HTML, /\.oldasks \.gone \.otext\{text-decoration:line-through\}/);
});

// Links open, and commands come with a Copy button (P43). The helper is run
// here with a stand-in for el, so what each line turns into is checked exactly.
test("links become links and commands get a Copy button, and nothing else does", () => {
  const from = BOARD_JS.indexOf("const BT = "), to = BOARD_JS.indexOf("const clear = (e) =>");
  const el = (tag, props = {}, ...kids) => ({ tag, props, kids });
  const rich = new Function("el", "toast", BOARD_JS.slice(from, to) + "\nreturn rich;")(el, () => {});
  const shape = (nodes) => nodes.map((n) => typeof n === "string" ? n : n.tag === "a" ? ["link", n.props.href] : ["code", n.kids[0].props.text]);

  assert.deepEqual(shape(rich("On your phone, open https://staging.example.com/studio and sign in.")),
    ["On your phone, open ", ["link", "https://staging.example.com/studio"], " and sign in."]);
  assert.deepEqual(shape(rich("See (https://example.com/a_(b)).")), ["See (", ["link", "https://example.com/a_(b)"], ")."]);
  assert.deepEqual(shape(rich("npx wrangler secret put ID --env staging   (paste the Client ID)")),
    [["code", "npx wrangler secret put ID --env staging"], "   (paste the Client ID)"]);
  assert.deepEqual(shape(rich("In a terminal: cd ~/projects/site && git pull")), ["In a terminal: ", ["code", "cd ~/projects/site && git pull"]]);
  assert.deepEqual(shape(rich("Reply " + "\x60go studio route\x60" + " when ready.")), ["Reply ", ["code", "go studio route"], " when ready."]);
  assert.deepEqual(shape(rich("one\ngit status")), ["one", "\n", ["code", "git status"]]);
  // A bare web address links too (card ab5ec76c), over https.
  assert.deepEqual(shape(rich("Open staging.example.com")), ["Open ", ["link", "https://staging.example.com"]]);
  // Plain words stay plain: an email, a file name, a lone backtick, a capitalized word, a javascript: address.
  for (const t of ["Mail ops@example.com", "Edit src/board.js", "a " + "\x60" + "b", "Export the list", "Set-up the form", "javascript:alert(1)"]) assert.deepEqual(shape(rich(t)), [t], t);
  // Steps, asks, the log and the detail all draw through it.
  for (const s of ['class: "steptext" }, ...rich(step)', 'class: "txt" }, ...rich(l.text)', 'class: "qhow" }, ...rich(x.how)', 'el("li", {}, ...rich(it.text)', 'el("p", {}, ...rich(p))']) assert.ok(BOARD_JS.includes(s), s);
});

test("the board reads the watcher's status and says when nudges are not reaching the assistants", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("async function checkWatch("), BOARD_JS.indexOf("function headline("));
  assert.match(fn, /api\("\/api\/watch"\)/);
  for (const s of ["No watcher has ever polled", "Nudges have stopped", "running an old version", "was nudged and has not answered", "owned by a name that is not an agent", "Waiting on chat sessions you message yourself", "scripts/brain-watch.sh", "An old copy of the watcher is still running"]) assert.ok(fn.includes(s), s);
  assert.match(BOARD_JS, /function headline\(\) \{\n  checkWatch\(\);/);
  assert.match(BOARD_HTML, /<div id="watchbar" hidden><\/div>/);
});

test("the queue works an ask like the card page: steps with Done, result and question, and Send back to the owner or another agent", () => {
  const q = BOARD_JS.slice(BOARD_JS.indexOf("async function drawQueue()"), BOARD_JS.indexOf("function queueItem("));
  // Each action ask brings what its steps need (P232: the done steps come with the ask, no card is read), so its steps
  // get their buttons, and a change redraws the queue in place.
  assert.match(q, /for \(const x of asks\) if \(x\.kind === "action"\) x\.full = stepCard\(x\);/);
  // A step done there changes its own row in place, and the ask stays open (P191).
  assert.match(BOARD_JS, /if \(onChange\) \{ if \(said !== undefined\) done\.set\(step, said\); row\.replaceWith\(stepRow\(c, item, num, of, done, onChange, askId\)\); return; \}/);
  // The old button only worked with text already in the note box; it is gone.
  assert.doesNotMatch(q, /Ask a question instead/);
  const sb = q.slice(q.indexOf("function sendBack("));
  assert.match(sb, /text: "Send back"/);
  assert.match(sb, /to\.value = owner;/, "the session waiting is not the default");
  assert.match(sb, /a\.name === owner \? "Waiting on you/, "the waiting session is not marked");
  assert.match(sb, /agentNames\.some\(\(a\) => a\.name === target\)/, "a typo can send it to nobody");
  assert.match(sb, /api\("\/api\/agents"\)/, "no other agent to redirect to");
  // The reason goes on the card as an instruction to whoever it is sent to, and the card moves to them.
  const line = sb.indexOf('const line = "Sent back: "'), moved = sb.indexOf("await change(now.id, now.version, patch)");
  assert.ok(line > 0 && moved > line, "the card moves before the reason is on it");
  assert.match(sb, /kind: "instruction", files, \.\.\.\(target \? \{ to: target \} : \{\}\)/);
  assert.match(sb, /\{ owner: target, lane: "progress", waiting: null, action: "The person sent back the ask /);
});

test("every card says at the top whether anything is needed from the person, and what it waits on", () => {
  const src = BOARD_JS.slice(BOARD_JS.indexOf("const CARD_REF_RE"), BOARD_JS.indexOf("async function openPage("));
  // A tiny stand-in for the page's helpers: an element is its text, joined.
  const make = new Function("cards", "el", "link", "ago", "day", "LANE_NAME", src + "; return youLine;");
  const el = (tag, props, ...kids) => [props && props.text, ...kids].filter((k) => k !== null && k !== undefined).flat().join("");
  const link = (href, text) => text;
  const cards = [{ id: "75d95650-0000-0000-0000-000000000000", title: "6. Production release: proposal to agreement bundle", owner: "Host-CRM", lane: "queued" }];
  const youLine = make(cards, el, link, () => "1 hr ago", (d) => d, { queued: "Ready", staging: "Ready for release" });
  // Card a195d735 (13 Nov): Ready for release, "ships on Sam's approval (card 6)". Nothing is needed from him yet.
  const line = youLine({ id: "a195d735", lane: "staging", owner: "Host-CRM", waiting: "Card 75d95650 (card 6): it opens the one production ask for the bundle", asks: [], last_activity_at: "x" });
  assert.match(line, /^Nothing needed from you now\. Waiting on 6\. Production release: proposal to agreement bundle \(Host-CRM, Ready\)\. When it needs a decision or an approval from you, it comes to your queue as an ask\.$/);
  assert.match(youLine({ id: "b", lane: "progress", owner: "Codex", asks: [], last_activity_at: "x", updated_by_kind: "assistant" }), /^Nothing needed from you now\. Codex has the next step, last update 1 hr ago\./);
  assert.match(youLine({ id: "c", lane: "parked", asks: [], review_on: "2026-12-01" }), /^Nothing needed from you now\. Parked until 2026-12-01\./);
  assert.match(youLine({ id: "d", lane: "needs", asks: [] }), /^Needed from you: the step below\.$/);
  assert.equal(youLine({ id: "e", lane: "needs", asks: [{ state: "open" }] }), null, "the line repeats what the open asks already say");
  assert.equal(youLine({ id: "f", lane: "done", asks: [] }), null);
});

test("sending an ask back moves on like an answer: on the card's own page it opens the next card waiting on the person", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function askNode("), BOARD_JS.indexOf("function queueItem("));
  // One way to move on, used by Answer and by Send back.
  assert.match(fn, /const moveOn = \(said\) => \{/);
  assert.match(fn, /const back = sendBack\(x, card, after, moveOn, note, keep, needWords, openBox\);/);
  const sb = fn.slice(fn.indexOf("function sendBack("));
  assert.match(sb, /function sendBack\(x, card, after, moveOn, text, keep, needWords, openBox\)/);
  assert.match(sb, /moveOn\("Sent back to " \+ \(target \|\| "the assistants"\) \+ kept \+ "\. It leaves your list until it comes back"\);/);
  // Redrawing the same card is what left the person sitting on it.
  assert.doesNotMatch(sb, /It leaves your list until it comes back\."\); after\(\);/);
  const mo = fn.slice(fn.indexOf("const moveOn = "), fn.indexOf("const answer = "));
  assert.match(mo, /const next = nextMine\(x\.card_id\);/);
  assert.match(mo, /go\(next \? "\/cards\/" \+ encodeURIComponent\(next\.id\) : "\/queue"\);/);
});

test("an ask has one comment box: what is typed in it goes with an answer, or with Send back to the agent picked beside it", () => {
  const fn = BOARD_JS.slice(BOARD_JS.indexOf("function askNode("), BOARD_JS.indexOf("function queueItem("));
  const sb = fn.slice(fn.indexOf("function sendBack("));
  // On 13 Nov a note typed in the box went nowhere: Send back opened a second, empty box and its button read only that one.
  assert.equal((sb.match(/el\("textarea"/g) || []).length, 0, "Send back has a box of its own again");
  assert.doesNotMatch(fn, /back\.form/);
  assert.match(sb, /const words = text\.value\.trim\(\) \|\| \(pick\.count\(\) \? "See the attached file\." : ""\) \|\| \(why \? why\[1\] : ""\);\s*if \(!words\) return needWords\(/);
  // The reasons, the box and the To picker sit together, then every button that answers with Send back beside them.
  // Pend (card dc0f3ebb) follows: the same box saying "pend until tomorrow" opens its picker.
  assert.match(fn, /box\.append\(back\.chips, note, [\s\S]*?back\.to, [^)]*\), back\.pick\.list\);[\s\S]*?, box,\s*el\("div", \{ class: "qact answers" \}, \.\.\.acts, back\.send\), el\("div", \{ class: "qact later" \}, noteBtn, pendBtn, drop\)/);
  new Function(BOARD_JS);
});

test("a message between triple-backtick lines in an ask's steps stays one block with a Copy button, under the step above it", () => {
  // 27 Nov, card 08e197d5: the Facebook message to Nadia's Pizza was split into one step per line, so it could not be copied whole.
  const src = BOARD_JS.slice(BOARD_JS.indexOf('const DONE_STEP = "Done: step "'), BOARD_JS.indexOf("function stepRow("));
  const { groupSteps, stepLines } = new Function("const STEP_HEAD = /^[A-Z]{2,}\\b(?![a-z])/; const BT = String.fromCharCode(96);" + BOARD_JS.slice(BOARD_JS.indexOf("const CMD_START = "), BOARD_JS.indexOf("const URL_RE = ")) + src + "; return { groupSteps, stepLines };")();
  const fence = "```";
  const how = ["1. Open the Nadia's Pizza profile as the Northwind IT Solutions page.", "2. Tap Message and paste this, once:", fence, "Hello Nadia's team,", "", "Last week we mailed you a sample.", "The team at Northwind IT Solutions", fence, "3. Press Done."].join("\n");
  const items = groupSteps(stepLines(how));
  assert.deepEqual(items.map((x) => x.text), ["Open the Nadia's Pizza profile as the Northwind IT Solutions page.", "Tap Message and paste this, once:", "Press Done."]);
  assert.equal(items[1].subs.length, 1);
  assert.equal(items[1].subs[0], "\u0001Hello Nadia's team,\n\nLast week we mailed you a sample.\nThe team at Northwind IT Solutions", "the blank line and the line breaks are kept");
  // rich() draws the block as a copy box; both step lists read their lines through stepLines.
  assert.match(BOARD_JS, /if \(s\.startsWith\("\\u0001"\)\) return \[copyCode\(s\.slice\(1\), true\)\];/);
  assert.match(BOARD_JS, /groupSteps\(stepLines\(String\(x\.how \|\| ""\)\)\)/);
  assert.match(BOARD_JS, /const lines = stepLines\(text\);/);
  new Function(BOARD_JS);
});
