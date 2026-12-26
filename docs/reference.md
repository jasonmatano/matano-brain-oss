# How it works, part by part

What each part does and the rules it keeps, for people who run or change the code. To set up a board, see
[install.md](install.md). The P numbers are the order things were built in.

## Phases

| | | |
| --- | --- | --- |
| P1 | schema, the tenant wrapper, the cards API, export | done |
| P2 | sign-in by email magic link, sessions, roles owner, member, assistant | done |
| P3 | the board UI at `/`: lanes, drag to move, card panel, log, members | done |
| P4 | per-assistant API tokens (hashed), the token-protected export | done |
| P5 | MCP with OAuth | done |
| P6 | the import of an existing board (`POST /api/import`) | done |
| P3b | the card page at `/cards/:id`: edit in place, instructions to assistants, shortcuts, onboarding | done |
| P7 | per-tenant webhooks | |
| P8 | production | done |
| P9 | sign in with Google | done |
| P10 | lanes that say who has to act, priority, stalled cards, the new board, the assistants' guide | done |
| P11 | agents and roles, check_in, projects with a plan a person approves | this |
| P12 | asks: what a person is asked stands on its own, and is answered from the queue | done |
| P13 | files on cards: photos, video and PDFs in the prompt box, on a card and in replies | done |
| P14 | what the workspace knows: preferences, rules and answers assistants read before asking | done |
| P15 | pickup status | done |
| P16 | an assistant registers itself over MCP | done |
| P17 | the reply box under what a card asks, and the watcher that nudges the right session | this |

## Sign-in (P2)

- `POST /auth/start` takes `{ tenant, email }` and always answers 202 `{ sent: true }`, member or not.
  A member (not an assistant) gets a link at `BRAIN_ORIGIN`, good once for 15 minutes; five an hour.
- `GET /auth/verify?tenant=&t=` spends the link and sets `brain_session` (HttpOnly, Secure, Lax, 30 days).
- `POST /auth/signout` revokes the session. `GET /api/me` names the caller.
- `GET` and `POST /api/members` are owner only. Every write must be `application/json`.
- Only SHA-256 hashes of links and sessions are stored.

`DEV_AUTH=1` (tests only; `wrangler.toml` never sets it) takes the tenant and actor from
`x-brain-tenant` and `x-brain-actor` instead.

## Tokens (P4)

- An owner makes a token for a member whose role is `assistant`: `POST /api/tokens { email, label?, scope? }`.
  The answer carries `token` (`brain.<tenant>.<secret>`) once; only its SHA-256 is kept.
- `Authorization: Bearer <token>`. Scope `cards` reaches `/api/me`, the cards API and the export;
  scope `export` reaches only `GET /api/export.json` and `.md`; scope `wake` is the watcher's (P17). No token reaches members or tokens.
- `GET /api/tokens` lists them without secrets; `POST /api/tokens/:id/revoke` stops one at once.
  A token also stops when its member is removed or is no longer an assistant.

## MCP connector (P5)

Add `<BRAIN_ORIGIN>/mcp` as a remote MCP server in Claude, Codex or ChatGPT. The client finds
`/.well-known/oauth-protected-resource`, registers itself at `/oauth/register`, and sends the
person to `/oauth/authorize`, which signs them in by emailed link if needed and asks them to
Allow. PKCE S256 only; access tokens last an hour, refresh tokens 30 days and are replaced on use.
The tools act as `<email> via <client>`: `list_cards`, `get_card`, `create_card`, `update_card`
(with `if_version`), `add_log`, `inbox`, `export_board`, `guide`. An assistant API token with scope `cards` also works.

## The card page (P3b)

Every card has its own address, `/cards/:id`: the detail and the next step on the left, the work
log on the right, full screen on a phone. Owners and members edit fields in place (saved with
`if_version`; a change made elsewhere first is shown, not overwritten). Every change records
whether a person or an assistant made it (`updated_by_kind`, `actor_kind`). The "Reply or
instruct" box writes a log line of kind `instruction`; the MCP `inbox` tool lists instructions
no assistant has written under since. Keys: `/` search, `n` new card, `j` `k` next and previous,
`Esc` close, `?` help. An empty workspace opens with three steps to get going.

## Import (P6)

`POST /api/import { cards, lane_map?, dry_run? }`, owner only. Every card is checked before any
write and one problem refuses the whole import, listing every problem. `dry_run` is true unless
it is sent as `false`, and answers what would be created and how each lane maps. A card whose id
exists is skipped. Log lines keep their time and author, marked `(imported)`.

## Production (P8)

A push to `main` runs `deploy-production.yml`: tests, a check that `wrangler.toml` names the
production database, migrations, then the Worker.

The owner's steps, once, before the release pull request to `main` is merged:

1. Create the production D1 database and put its id in `[env.production]` in `wrangler.toml`
   (it reads `REPLACE_ME` until then, and the deploy refuses to run).
2. After the first deploy, attach your domain, such as `brain.example.com`, to the Worker and set `RESEND_API_KEY` on it.
3. Sign in there, open Members, and import the cards (below).

### Moving the Control Center's cards in

The account that owns the Control Center saves its `tasks` collection with the ArtifactData tool
(`out_dir`), then `node scripts/board-export.mjs <out_dir>/tasks > board.json`. Keys that are not
card fields are dropped and named. In Matano Brain, Members, Import cards: choose `board.json`; a dry run
shows what would be created, and nothing is written until the Import button. Cards whose id is
already there are skipped, so the import can be run again for cards added since.

## Sign in with Google (P9)

Built for any workspace, not only tenant one. Google proves the address; the workspace's
member list decides who gets in, and nobody is created by signing in. The emailed link stays
as a fallback.

- Signed out, `/`, `/cards/:id` and `/board.js` give only the sign-in page (no board code, no
  data, no script). The machine addresses (`/mcp`, `/oauth/token`, `/oauth/register`,
  `/.well-known/`) answer only to a valid token, and every token was approved by a signed-in
  person on `/oauth/authorize`, which is behind the same sign-in.
- `GET /auth/google?tenant=` sends the browser to Google with PKCE S256, a state and a nonce,
  kept in a 10 minute HttpOnly cookie signed with a key derived from `GOOGLE_CLIENT_SECRET`.
- `GET /auth/google/callback` checks the cookie and state, exchanges the code, then checks the
  ID token: RS256 against Google's keys, issuer, audience, expiry, nonce, `email_verified`.
- Settings per environment: `GOOGLE_CLIENT_ID` (a var) and `GOOGLE_CLIENT_SECRET` (a secret the
  owner sets). Without both, the Google button is hidden and `/auth/google` answers 503.
- Google Cloud: one OAuth client (Web application) with the redirect URIs
  `https://<your board>/auth/google/callback`, one for staging and one for production.

## Lanes, priority and stalled cards (P10)

| id | on the page | what it asks |
| --- | --- | --- |
| `inbox` | Inbox | nothing; a new card lands here |
| `needs` | Needs you | stopped until a person acts |
| `progress` | Working | an owner and a next step (`action`), or the move is refused |
| `staging` | Ready for release | |
| `queued` | Ready | |
| `pending` | Pending | a person put it aside until `pend_until`; it comes back by itself (P76) |
| `parked` | Parked | why, in `waiting`; `review_on` defaults to 30 days out (an assistant: a dated outside wait, at most 3 days, P77) |
| `backlog` | Backlog | ideas nobody is doing yet; not counted as parked, folded on the board (P77) |
| `done` | Done | |

`priority` is `urgent`, `high`, `normal` or `low`, and the list runs in that order inside a lane.
`due` and `review_on` are days, `YYYY-MM-DD`. A card in Working with no field changed and no log
line for 24 hours comes back with `stalled: true`; `GET /api/cards?stalled=true` lists only those.

The board at `/` opens with what needs a person, a box that files a new card into the Inbox, a
count per lane (drop a card on one to move it), and the cards lane by lane. Parked and Done start
folded. Light and dark follow the system until the button in the header picks one.

Assistants learn how to share the board from the MCP `guide` tool (`src/guide.js`): check the
inbox, claim a card with `if_version`, log what matters, hand off by lane.

## Time zone

A workspace has one time zone, `timezone` in its settings, set by an owner under Agents. Today, the day a note files
under, the Work log, the recap and the times on cards follow it. A workspace that never set one runs on UTC;
migration `0039` gave the workspaces that existed `America/New_York`, which the code had fixed until then.

## Agents, roles and projects (P11)

An agent is a named assistant: a provider, the account it runs under and the roles it holds.
One account can be several agents. Its name is what a card's `owner` says. The workspace's
roles and businesses are lists in `settings`; a new workspace starts with the roles in
`DEFAULT_ROLES` (`src/work.js`).

- `GET /api/agents` lists them with what each holds and whether it is `active` (checked in
  within the hour), `idle` or `never`. `POST /api/agents { name, provider, account?, roles? }`
  adds or changes one and `POST /api/agents/:id/remove` removes it; owner only.
- `GET /api/settings`; `PUT /api/settings/roles|businesses { value: [...] }`, owner only.
- MCP `check_in { agent }` marks the agent as here and answers with its inbox, the cards it
  holds, the cards ready for its roles and, for a coordinator, the projects waiting for a plan.

A project is an outcome several agents share: `draft`, `proposed`, `active`, `done` or `parked`.

- `POST /api/projects { title, brief?, business?, priority?, due? }` makes a draft.
- `POST /api/projects/:id/plan { if_version, cards, agents? }` (MCP `propose_plan`) puts the
  plan's cards in the inbox and makes the project `proposed`. Nothing starts.
- `POST /api/projects/:id/approve { if_version }` is a person's alone: the project is `active`
  and its cards move to Ready. Until then none of its cards can enter Working.
- `GET /api/projects?status=`, `GET` and `PATCH /api/projects/:id` (finish, park, reopen, edit).

Migration `0008` rebuilds `events` to admit the kinds `agent`, `project` and `setting`, keeping
every row and id.

## Asks (P12)

An ask is the only way an assistant puts something in front of a person, and it stands on its
own: a `decision` (the question, 2 to 5 options each saying what it does, the recommended one
first and why), an `action` (an instruction and the exact steps) or an `approval` (exactly what
is approved). Every ask says what happens once it is answered. One that points somewhere else
("see the log", "Q1 to Q3") is refused (`src/asks.js`).

- `POST /api/cards/:id/asks { asks: [...] }` (MCP `ask_person`): the card moves to Needs you.
- `GET /api/asks` (MCP `list_asks`): every open ask, most urgent card first. `/queue` shows them.
- An ask for later carries `not_before`, `YYYY-MM-DD HH:MM` on the workspace's clocks. It is not in the queue until
  then. When every open ask on a card is for later, the Brain snoozes the card until the first one. Bringing the card
  back, or snoozing it by hand, clears the times. An action whose text names a later day is refused without
  `not_before`; `"now"` says it can be done already.
- An action whose steps are done in a website goes to the browser session first (`src/browser.js`): the agent with the
  role Browser work seen in the last 90 minutes. It gets a line on the card, does what it can, and corrects the ask to
  what is left; the answer still goes to the agent that asked. The ask is out of the queue for at most 90 minutes
  (`browser_until`). `browser: true` or `false` on the ask overrides the Brain's reading of the steps.
- `POST /api/asks/:id/answer { choice | approve | done, note? }`: a person only. The answer is
  logged on the card as an instruction; after the last one the card returns to its owner.
  `approve: false` needs a `note` that says why: the asker fixes that and asks again.
- `POST /api/asks/:id/withdraw`.

### Steps and corrections (P22)

- On a card's page each step of an action ask has **Mark done** and **Stuck or question**. Done writes
  a note, `Done: step 2 of 6: <the whole step>`, which tells nobody: it is the person's own progress.
  Stuck writes an instruction, `Stuck on step 2 of 6: ...`, which reaches the owner. The ask itself is
  finished only by its own button.
- A wrong ask is replaced, not added to: `ask_person` takes `replaces` (ids of open asks on the card,
  which are withdrawn), and `withdraw_ask` takes one back. When asks stay open beside a new one, the
  answer lists them under `still_open`. Withdrawing the last ask hands the card back to its owner.
- An open card's page reads the card again every 20 seconds and redraws when it changed, except while
  the person is typing.

### Sending to one agent (P25)

- The message box sits under the next step on every card. It has a **Send to** list: the card's
  owner first, then coordinators, then every other agent.
- The line is logged as an instruction with `to` (migration 0012, `card_log.to_agent`). `inbox` and
  `/api/wake` go by `to`, so the named agent is the one nudged, even on a card somebody else holds.
  With no name it is for the card's owner, as before.
- The next step is headed "Next step, for <owner>", so a person can tell it is not theirs.

### Pending (P76, card dc0f3ebb)

A person puts a card or an ask aside until a time, and it comes back by itself (`src/pend.js`, migration 0018).

- `POST /api/cards/:id/pend { if_version, until }`: a person only. `until` is an ISO time with its zone, in the
  future, at most a year out. The card moves to the `pending` lane with `pend_until` (UTC), `pend_from` (the lane
  it left) and `pend_by`. Pending it again changes the time and keeps `pend_from`.
- `POST /api/cards/:id/unpend`: a person brings it back now. A person moving it out by hand does the same.
- `GET /api/pending`: every pending card, soonest back first. `/pending` shows them with Bring back now.
- Each watcher poll of `/api/wake` brings back every card whose time has come (at most 10 a poll), to the lane it
  left, with a line addressed to its owner. Needs you with no open ask left goes to the owner in Working instead,
  and Working with no owner or next step goes to Ready.
- Agents cannot pend, cannot move a pending card out, and cannot ask on one. Its asks leave the queue meanwhile.
  `update_card` and `create_card` over MCP do not offer the lane.
- On the board: a Pend button on every card page and every ask, with quick picks (2 hours, this evening 6 PM ET,
  tomorrow 9 AM ET, Monday 9 AM ET) and a date and time box. Typing "pend until tomorrow" in an ask's comment box
  opens the same picker with that time marked.

### Parked and Backlog (P77, card dc0f3ebb)

- An assistant parks a card only for an outside wait: `waiting` must carry a date ("Letter mailed 2026-11-19",
  "19 Nov", "Nov 19", "11/19"), and `review_on` is at most `PARK_DAYS` (3) out, which is also its default. The
  rule applies when an assistant parks, or changes `waiting` or `review_on` on a parked card; other fields change
  as before. A person parks as before.
- Ideas for later go to the `backlog` lane (migration 0019), with no wait and no date. The board folds it with
  Parked and Done.

### Nothing idle (P78, card dc0f3ebb)

`src/idle.js`, on the watcher's five minute tick. For a card in Working, Ready for release or Ready owned by a
registered agent:

- 2 hours (`IDLE_HOURS`) with nothing from its owner (a line or a change that names the owner, or names no agent,
  or the owner being given the card): one line addressed to the owner with its next step. It reaches the owner's
  inbox, so the watcher nudges it and a parked session starts again.
- 2 hours after that line, still nothing: the card goes to the lead (lane Ready, or it stays in Ready for release),
  with a line to each. The lead is the first registered agent in the workspace's `leads` list (Agents page), else
  the Claude coordinator seen last. The lead's own cards are only nudged.
- Owned by an app the watcher cannot reach (not Claude): flagged to the lead once, after 12 hours (`FLAG_HOURS`).
- Ready for release for 12 hours, counted from when it got there: flagged to the lead once per stay.
- Needs you, Pending, Parked, Backlog and Done are never touched, nor a card waiting on a moving card. A card the
  person sent back (its ask still open, the card in Working) counts.

### Refused approvals come back (P80, card dc0f3ebb)

- MCP `report_refused { card_id, command, session, machine?, why? }`: a session whose own permission check refused a
  command the person approved logs it and puts an action ask in the person's queue: open that window on that
  machine, type the command, allow it. The answer comes back to that session.
- The Brain's own merge on Approve: a failure only the person can fix (no `GITHUB_MERGE_TOKEN`, or GitHub answering
  401, 403 or 404) files an action ask with the fix. New commits, a closed pull request or a conflict go back to the
  session, as before.

### Role views (P82, project b2ac6c1e)

`/roles/lead-discovery`, `/roles/marketing` and `/roles/social-media`, linked as Roles in the nav. A card shows in
a view by its role, by its area, or because its owner holds one of the view's roles (`ROLE_VIEWS` in
`src/board.js`). Each view has its own counts (Needs you, Working, Idle, Ready for release, Ready, Pending, Parked)
and lists each card's result line and next step. Leads stay in the CRM and tickets in Syncro; cards link to them.

## Sign-in through Cloudflare Access (P36)

With `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` and `ACCESS_TENANT` set (plain vars in `wrangler.toml`, none
secret), Cloudflare Access does the login and the Worker checks its token on every request
(`src/access.js`): RS256 signature against the team's keys, issuer, audience, expiry, and that the
address is a current member who is not an assistant. The emailed link is then switched off (410), and
Sign out goes to Access's logout page.

Access setup, once, in Zero Trust:
- One self-hosted app for the whole host, policy Allow for the people who sign in, login method Google.
- One more app with the Bypass action for the paths assistants use with tokens: `mcp`, `api`,
  `oauth/token`, `oauth/register`, `.well-known`. The Worker still checks every request on them.

The mark (`src/icon.js`) is served at `/icon.svg`, `/favicon.ico` and `/apple-touch-icon.png`.

### Pictures from assistants (P41)

- MCP `attach_file` puts a photo, video or PDF on a card from base64 (at most 8 MB), optionally under a
  new log line. Agents used to say "screenshots in chat", which the person cannot see from the board.
- An ask takes `files` (ids already on its card); the pictures show with the ask, on the card and in
  My queue. Migration 0013 adds `asks.files_json`.
- An ask that points at a chat, a session or a terminal is refused, like one that points at the log.

## Files on cards (P13)

A photo, a video or a PDF belongs to one card and may ride one line of its log. The bytes live
in the workspace's R2 bucket (binding `FILES`) under `<tenant>/<id>`; only `src/files.js`
touches the bucket. Types and sizes are listed there; SVG and HTML are refused.

- `POST /api/cards/:id/files?name=` with the file as the body and its type as the content type.
- `POST /api/cards/:id/log { text?, kind?, files: [ids] }` ties uploaded files to the new line.
- `GET /api/files/:id` serves it to somebody signed in to that workspace, sandboxed, with ranges.
- `POST /api/files/:id/remove`: a person removes any file, an assistant only one it added.
- MCP `get_file` shows an assistant a picture; `get_card` lists a card's files.

The prompt box, the card and the message box each take files, and pasting a screenshot works.

## What the workspace knows (P14)

Preferences, rules, decisions, facts and answers already given, so no assistant asks twice.

- `GET /api/knowledge?q=&kind=&topic=` searches it (every word must appear); `GET /api/knowledge.md`
  is the whole of it as Markdown. `POST /api/knowledge { kind, text, question?, topic? }` adds one.
- `POST /api/knowledge/:id/retire` is a person's alone. Nothing is edited or deleted.
- A decision answered through an ask is remembered by itself, with the card it came from.
- MCP `recall` and `remember`; `check_in` hands every agent the standing preferences and rules;
  `ask_person` answers with `already_known` when something related is on record. `/knowledge` shows it.

## Telling a session it has something new (P17)

The board cannot start an assistant. `GET /api/wake` says which agents have something that
arrived after they last checked in (a person's reply on a card they own, or a card assigned to
them), and how many replies sit on cards no registered agent owns. It returns card ids and times,
never card text.

`scripts/brain-watch.mjs` runs on the machine where the sessions live as tmux panes. It asks
`/api/wake` every 30 seconds with an assistant API token and types one fixed line into the right
pane: "Brain: 2 new items for <agent>. Call check_in as <agent> now and handle what it returns."
It uses no model. Setup:

1. On that machine: `node scripts/watcher-token.mjs https://<your board> <workspace>`. It makes the token, keeps it in
   `~/.config/brain-watch/token` where only you can read it, and prints a link and a check code. The token is
   never printed. An owner opens the link, compares the code and presses Allow. The link holds only the token's
   SHA-256. The token has scope `wake`: it reaches `GET /api/wake` and nothing else.
2. Write `watch.json`: `{ "url": "https://<your board>", "token_file": "<the full path from step 1>", "default": "<coordinating agent>", "agents": { "<agent name>": "<tmux target>" } }`.
3. `sh scripts/brain-watch.sh watch.json`, or, so it also starts when the machine starts, install
   `scripts/brain-watch.service` (the steps are at its top).

brain-watch.sh keeps the watcher current: it pulls the latest code, runs the watcher, and runs it
again whenever it exits. A token file other users can read is refused. To replace the token, run watcher-token.mjs with
`--new`, allow the new link, and revoke the old one under Members. The watcher pulls every 15 minutes (`"update_minutes"` in watch.json;
`"auto_update": false` turns it off) and exits when its own code changed, so the loop starts the
new version. Each copy reports its host and process, so the board shows an old copy left running
beside the current one. It reads watch.json again on every check, so an edit (a new agent, a
starter) is live within one interval with no restart; a file it cannot parse keeps the last good one.

The line typed is built from the agent's name and a count only; a name or tmux target with other
than letters, digits and a few marks is refused, and tmux is run without a shell.
If the assistant has exited and only a shell is left in its window, nothing is typed, and the watcher's log says so.

Stopped sessions are started too, when the board has news for them, if the box has a script that
can start them. There are two ways to name it in watch.json:

- `"starter": { "command": "/abs/path/to/script", "args": ["start", "{name}"], "sessions": ["<agent name>"] }`
  for a script that only starts the sessions listed here.
- `"sessions_tool": { "command": "/abs/path/to/script", "sessions": "/abs/sessions.conf", "snapshot": "/abs/sessions.tsv", "parked": "/abs/parked.txt" }`
  for a script that manages all of them. `script start NAME` starts that one session and
  `script snapshot` saves what is running. `sessions` lists what it can start, one `name|dir|cmd` a
  line. `parked` holds the names it must not start by itself.

`"spin": "on"` also closes the sessions of agents that have been quiet for a day and hold nothing,
and starts them again when the board has news. It needs a `sessions_tool` with a `parked` file, and
an `"always_on"` list of the agents that must stay up; without the list nothing is closed.
`"spin": "dry"` only says what it would do.

For the starter, the command must be an absolute path and its arguments must carry `{name}`, so it starts one
session, never all of them. It is run without a shell, and the sessions it names count as reachable.
A starter's sessions may have their own tmux names: the watcher starts one when the session in its
watch.json target is not running (Main in tmux `projects`: `"Main": "projects:0.0"`).
A fresh session on an account that never opened its folder stops at Claude's trust prompt, which a
person answers once.

On a card waiting on a person, the reply box sits directly under what the card asks: Done sends
the reply and hands the card back, Send keeps it with the person.

## Cards API

- `GET /api/cards?lane=&area=&owner=&priority=&stalled=&q=&limit=` lists cards
- `POST /api/cards` creates one: `{ title, lane?, priority?, due?, review_on?, order?, area?, ref?, owner?, waiting?, detail?, action?, summary?, links? }`
- `GET /api/cards/:id` returns the card, its log and its last 20 events
- `PATCH /api/cards/:id` takes `{ if_version, patch }` and answers 409 with `current` when the card has moved on
- `POST /api/cards/:id/log` takes `{ text }` and appends a line
- `GET /api/export.json` and `GET /api/export.md` are read only

## Tests

`npm test`, on Node 22.5 or later, against real SQLite with the migrations applied.
