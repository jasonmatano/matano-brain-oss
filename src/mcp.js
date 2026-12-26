// The MCP server (P5): Streamable HTTP at POST /mcp, answered as plain JSON.
// Tools are the cards API and nothing more; the caller is an OAuth access token
// or an assistant API token with scope cards, never a session cookie.
import { renewAsk } from "./oldasks.js";
import { readOnly } from "./readonly.js";
import { GUIDE, GUIDE_SHORT } from "./guide.js";
import { askPerson, listAsks, withdrawAsk } from "./asks.js";
import { reportRefused } from "./refused.js";
import { mergeRepos } from "./merge.js";
import { listClients } from "./clients.js";
import { writeNote, listNotes } from "./notes.js";
import { listIdeas } from "./ideas.js";
import { cardFull, shortLog, fileForAssistant, putFileBase64, attachToLine, longNote } from "./files.js";
import { remember, recall, KINDS } from "./knowledge.js";
import { sortCapture, SORT_KINDS } from "./capture.js";
import { registerAgent, getSettings } from "./work.js";
import { checkIn, listAgents, listProjects, getProject, createProject, proposePlan, addRoles, setAgentRoles } from "./work.js";
import { HttpError, LANES, PRIORITIES, listCards, getCard, createCard, updateCard, addNote, exportMarkdown, inbox } from "./cards.js";

// An MCP caller is always an assistant: a token, or a client acting for the person who approved it. Every session on
// one account shares that actor, so a write also carries the registered agent the caller says it is, checked in one()
// below. It is what tells the sender of an addressed line from the agent it is for (d4021b6c).
const writer = (who, a = {}) => ({ name: who.actor, kind: "assistant", agent: typeof a.agent === "string" && a.agent.trim() ? a.agent.trim() : null });
// Every tool takes agent, so no tool has an empty input schema: Gemini refuses an object with no properties (P98).
const AGENT = { type: "string", description: "Your agent name, exactly as you checked in. Pass it on every write: several agents can share one account, and the board tells them apart by it" };

export const PROTOCOL = "2025-06-18";
const CARD_FIELDS = {
  title: { type: "string" }, lane: { type: "string", enum: LANES.filter((l) => l !== "pending") }, area: { type: "string" }, ref: { type: "string" },
  owner: { type: "string" }, waiting: { type: "string" }, detail: { type: "string" }, action: { type: "string" },
  summary: { type: "string" }, order: { type: "number" },
  priority: { type: "string", enum: PRIORITIES }, due: { type: "string", description: "A day, YYYY-MM-DD" },
  review_on: { type: "string", description: "For a parked card: the day to look again, YYYY-MM-DD" },
  role: { type: "string", description: "Which role should pick this card up" }, project_id: { type: "string" },
  client: { type: "string", description: "The enrolled client this work is for, by key (list_clients)" },
  theme: { type: "string", description: "For an idea: its theme: one of the workspace businesses (settings), Personal, or another of a few words (at most 40 characters)" },
  links: { type: "array", items: { type: "object", properties: { label: { type: "string" }, url: { type: "string" } }, required: ["url"] } },
};

export const TOOLS = [
  { name: "list_cards", description: "List cards on the board, by lane, then priority, then position. Filter by lane, area, owner, client, priority or a search phrase; stalled true gives only cards in Working that nobody has written on for a day.",
    inputSchema: { type: "object", properties: { lane: { type: "string", enum: LANES }, area: { type: "string" }, owner: { type: "string" }, client: { type: "string" }, q: { type: "string" }, priority: { type: "string", enum: PRIORITIES }, stalled: { type: "boolean" }, limit: { type: "integer", description: "How many, 1 to 1000" } } },
    annotations: { readOnlyHint: true }, run: (db, _who, a) => listCards(db, a) },
  { name: "get_card", description: "Pass the full id, or its first 8 characters. One card with its log, its last 20 changes, what is asked of a person on it, and its files (look at one with get_file). Read its version before changing it. A long card with a current summary comes without the assistants' older log lines; whole_log true brings them.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, whole_log: { type: "boolean" } }, required: ["id"] },
    annotations: { readOnlyHint: true }, run: async (db, _who, a) => shortLog(await cardFull(db, a.id), a.whole_log === true) },
  { name: "create_card", description: "Make a card. It starts in the lane given, or inbox. Lane progress needs an owner and an action.",
    inputSchema: { type: "object", properties: { ...CARD_FIELDS, agent: AGENT }, required: ["title"] },
    // agent says who is writing, not a card field: on its own it refused every create that named its agent.
    run: (db, who, a) => { const { agent, ...fields } = a; return createCard(db, writer(who, a), fields); } },
  { name: "update_card", description: "Change a card's fields, and how a card is claimed: lane progress with owner and action. Pass the version you read; if somebody changed it since, nothing is saved and the current card comes back.",
    inputSchema: { type: "object", properties: { agent: AGENT, id: { type: "string" }, if_version: { type: "integer" }, patch: { type: "object", properties: CARD_FIELDS } }, required: ["id", "if_version", "patch"] },
    run: (db, who, a) => updateCard(db, writer(who, a), a.id, a.if_version, a.patch) },
  { name: "add_log", description: "Append a line to a card's log. Lines are never edited or removed. A line is seen only by whoever reads the card: to ask another agent for something without handing the card over, pass to with its exact name, and the line reaches that agent's inbox and the watcher. To hand the card over, set owner with update_card instead. Writing an agent's name in the text tells it nothing.",
    inputSchema: { type: "object", properties: { agent: AGENT, id: { type: "string" }, text: { type: "string" }, to: { type: "string", description: "Another agent's exact name (list_agents), when this line asks it for something" } }, required: ["id", "text"] },
    run: (db, who, a, env) => longNote(db, env, writer(who, a), a.id, a.text, a.to ? { to: a.to } : {}) },
  { name: "inbox", description: "Instructions people have left on cards that no assistant has handled yet, oldest first, across the workspace; check_in gives you only yours. One is handled once an assistant writes on its card (add_log), changes the card (update_card) or asks a person on it (ask_person) after it; it then leaves the inbox and stays on the card's log.",
    inputSchema: { type: "object", properties: { limit: { type: "integer", description: "How many, 1 to 200" } } },
    annotations: { readOnlyHint: true }, run: (db, _who, a) => inbox(db, a) },
  { name: "export_board", description: "The whole board as Markdown, grouped by lane, with every log. Read only.",
    inputSchema: { type: "object", properties: { agent: AGENT } }, annotations: { readOnlyHint: true }, run: (db) => exportMarkdown(db) },
  { name: "check_in", description: "Call this first, every session, with your agent name. It marks you as here and answers with everything you need to start: instructions from people, the cards you hold, cards ready for your roles, and, for a coordinator, projects waiting for a plan.",
    inputSchema: { type: "object", properties: { agent: { type: "string" } }, required: ["agent"] },
    run: (db, who, a) => checkIn(db, writer(who, a), a.agent) },
  { name: "register_agent", description: "Add yourself to the board the first time you connect. The answer has start_here: do its steps now, and save its remember_this text to your memory if you have one. name is what you will put in a card's owner and must stay the same every session (for example 'Claude CRM engineer'). provider is claude, chatgpt, codex, grok, cursor or other. account is the login you run under. roles come from this workspace's list, which list_roles returns. You can only add an agent that does not exist; an owner changes or removes one.",
    inputSchema: { type: "object", properties: { name: { type: "string" }, provider: { type: "string", enum: ["claude", "chatgpt", "codex", "grok", "cursor", "other"] }, account: { type: "string" }, roles: { type: "array", items: { type: "string" } }, note: { type: "string" } }, required: ["name", "provider"] },
    run: (db, who, a) => registerAgent(db, writer(who, a), a) },
  { name: "write_note", description: "File a note in the person's daily notes (the Brain's second brain): personal or business, under today in the workspace's time zone unless day is given. Use it for something the person said to remember, not for card progress (that is add_log).",
    inputSchema: { type: "object", properties: { agent: AGENT, text: { type: "string" }, kind: { type: "string", enum: ["personal", "business"] }, day: { type: "string", description: "YYYY-MM-DD, in the workspace's time zone" } }, required: ["text"] },
    run: (db, who, a) => writeNote(db, writer(who, a), { text: a.text, kind: a.kind, day: a.day }) },
  { name: "search_notes", description: "Search the person's daily notes by words, kind (personal or business) or day. Newest day first.",
    inputSchema: { type: "object", properties: { agent: AGENT, q: { type: "string" }, kind: { type: "string", enum: ["personal", "business"] }, day: { type: "string", description: "YYYY-MM-DD" } } },
    annotations: { readOnlyHint: true }, run: (db, _who, a) => listNotes(db, { q: a.q, kind: a.kind, day: a.day }) },
  { name: "list_ideas", description: "Ideas the person sent from the Ideas page, newest first, each with the latest feedback an agent wrote. An idea assigned to you is a card: write your one-line feedback on it with add_log.",
    inputSchema: { type: "object", properties: { agent: AGENT } }, annotations: { readOnlyHint: true }, run: (db) => listIdeas(db) },
  { name: "list_clients", description: "The workspace's clients: key, name, CRM domain and Syncro customer id, the last two when those systems are connected. A card's client is one of these keys; list_cards with client gives that client's work.",
    inputSchema: { type: "object", properties: { agent: AGENT } }, annotations: { readOnlyHint: true }, run: (db) => listClients(db) },
  { name: "list_roles", description: "The roles and businesses this workspace uses. A card's role and an agent's roles come from this list.",
    inputSchema: { type: "object", properties: { agent: AGENT } }, annotations: { readOnlyHint: true }, run: (db) => getSettings(db) },
  { name: "add_roles", description: "Add roles to this workspace's list (never removes one), when work needs a role the list does not have yet. Recorded with your name.",
    inputSchema: { type: "object", properties: { agent: AGENT, roles: { type: "array", items: { type: "string" } } }, required: ["roles"] },
    run: (db, who, a) => addRoles(db, writer(who, a), a.roles) },
  { name: "set_agent_roles", description: "Set the roles a registered agent holds (the whole list; it replaces the old one), so its cards show on the right Roles pages and ready cards for those roles reach it. Every role must be on the workspace's list (add_roles first). Recorded with your name and the old list.",
    inputSchema: { type: "object", properties: { agent: AGENT, name: { type: "string", description: "The agent whose roles you set" }, roles: { type: "array", items: { type: "string" } } }, required: ["name", "roles"] },
    run: (db, who, a) => setAgentRoles(db, writer(who, a), a.name, a.roles) },
  { name: "list_agents", description: "Every agent on this board: its roles, when it last checked in, and what it is working on. Use it to see who holds what before starting something. An agent that has gone quiet for days with nothing open is dormant and left out; pass include_dormant to see those too. Giving one a card or sending it a line brings it back.",
    inputSchema: { type: "object", properties: { include_dormant: { type: "boolean", description: "Also list dormant agents, marked dormant" } } }, annotations: { readOnlyHint: true }, run: (db, _who, a) => listAgents(db, { includeDormant: a.include_dormant === true }) },
  { name: "list_projects", description: "Projects, newest first, with how many of their cards are done. Filter by status: draft (waiting for a plan), proposed (waiting for a person to approve), active, done, parked.",
    inputSchema: { type: "object", properties: { status: { type: "string", enum: ["draft", "proposed", "active", "done", "parked"] } } },
    annotations: { readOnlyHint: true }, run: (db, _who, a) => listProjects(db, a) },
  { name: "get_project", description: "One project with its brief, its cards and who is on it. Read its version before proposing a plan.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    annotations: { readOnlyHint: true }, run: (db, _who, a) => getProject(db, a.id) },
  { name: "create_project", description: "Open a draft project for an outcome several agents share, when the person asked for one or a card says to plan one. title is the outcome, brief what the person said and what done looks like (quote them), business and priority if known. It starts as a draft: next call propose_plan on it with its cards. Nothing starts until the person approves the plan. Search list_projects first so you do not open it twice.",
    inputSchema: { type: "object", properties: { agent: AGENT, title: { type: "string" }, brief: { type: "string" }, business: { type: "string" }, priority: { type: "string", enum: PRIORITIES }, due: { type: "string", description: "A day, YYYY-MM-DD" }, coordinator: { type: "string", description: "The coordinator agent who plans it, when the person named one. Leave out for any coordinator" } }, required: ["title"] },
    run: (db, who, a) => { const { agent, ...fields } = a; return createProject(db, writer(who, a), fields); } },
  { name: "propose_plan", description: "Propose how a draft project gets done: its cards (title, action, role, priority, due) and the agents on it. The cards wait in the inbox and nothing starts until a person approves the plan. One clear outcome per card, and a role on each so the right agent picks it up. When the person sent the plan back (plan_feedback in check_in), change the proposed cards with update_card first, then propose again here: cards may then be empty, and agents is then the whole team (an agent left out is taken off the project).",
    inputSchema: { type: "object", properties: { id: { type: "string" }, if_version: { type: "integer" },
      cards: { type: "array", items: { type: "object", properties: CARD_FIELDS, required: ["title"] } },
      agents: { type: "array", items: { type: "object", properties: { agent: { type: "string" }, role: { type: "string" } }, required: ["agent"] } } }, required: ["id", "if_version", "cards"] },
    run: (db, who, a) => proposePlan(db, writer(who, a), a.id, a.if_version, a) },
  { name: "ask_person", description: "The only way to put something in front of a person. Each ask stands on its own, so they can answer from their queue without opening anything: never 'see the log' or 'Q1 to Q3'. kind decision: text is the question, options are 2 to 5 of {label, means} with the recommended one first, because says why it is recommended. kind action: text is the instruction starting with a verb, how is the exact steps one per line. Anything the person chooses (a price, how many, which one, whether) is a decision, never an action or an approval, one ask per choice; a value only they know is an action that says \"Reply with ...\". kind approval: text names what to approve, how says exactly what is approved with any cost or effect. Every ask has then: what happens once it is answered. Something the person can only do from a later time (a call on Tuesday, a shop that opens at 10) carries not_before, and stays out of their queue until then. An ask about pictures lists them in files (ids from attach_file, on this card), and they are shown with it. The card moves to Needs you; when the last ask is answered it comes back to you with the answers in your inbox. If an ask you made was wrong, pass its id in replaces with the corrected ask: the person must never see two asks for the same thing.",
    inputSchema: { type: "object", properties: { agent: AGENT, card_id: { type: "string" }, asks: { type: "array", minItems: 1, maxItems: 7, items: { type: "object", properties: {
      kind: { type: "string", enum: ["decision", "action", "approval"] }, text: { type: "string" }, then: { type: "string" }, how: { type: "string" }, because: { type: "string" },
      options: { type: "array", items: { type: "object", properties: { label: { type: "string" }, means: { type: "string" } }, required: ["label", "means"] } }, files: { type: "array", items: { type: "string" } },
      not_before: { type: "string", description: "The first moment the person can do this, YYYY-MM-DD HH:MM on the workspace's clocks. Until then it is not in their queue, and a card with nothing else for them is snoozed. An action whose text names a later day needs it: pass \"now\" when they can do it already." },
      browser: { type: "boolean", description: "On an action: whether its steps are done in a website or an admin console. Such an ask goes to the browser session first, which does what it can, and the person gets what is left. The Brain works it out from the steps; pass false when only the person can do any of it, true when it was missed." },
      merge: { type: "object", description: "A production release only (kind approval): the pull request into main that the Brain merges when the person approves. repo is owner/name, pr its number, sha its head commit in full. If anything is pushed after you ask, the Brain does not merge; ask again with the new head.", properties: { repo: { type: "string" }, pr: { type: "integer" }, sha: { type: "string" } }, required: ["repo", "pr", "sha"] } }, required: ["kind", "text", "then"] } },
      replaces: { type: "array", items: { type: "string" }, description: "Ids of open asks on this card that these asks take the place of. One ask replacing one changes it in place: same id, and what the person said stays under it. Otherwise the old ones are withdrawn. At most 7 asks may be open on a card." },
      reply: { type: "string", description: "With replaces, when the person sent the ask back or asked about it: what you changed, or the answer to their question, in a sentence or two. Shown under the ask, so they need not open the card." } }, required: ["card_id", "asks"] },
    run: (db, who, a, env) => askPerson(db, writer(who, a), a.card_id, a.asks, { replaces: a.replaces || [], repos: mergeRepos(env), reply: a.reply ?? null }) },
  { name: "withdraw_ask", description: "Take back an open ask: it was wrong, was answered another way, or is no longer needed. The person stops seeing it. Give reason (why, written on the card) and next (your next step, which becomes the card's). With no ask left open the card comes back to you in Working. If you still need the person, replace the ask with ask_person and replaces instead.",
    inputSchema: { type: "object", properties: { agent: AGENT, id: { type: "string" }, reason: { type: "string" }, next: { type: "string" } }, required: ["id", "reason", "next"] },
    run: (db, who, a) => withdrawAsk(db, writer(who, a), a.id, { reason: a.reason, next: a.next }) },
  { name: "renew_ask", description: "Say an open ask is still needed. An ask that waited 3 days in the person's queue gets a daily line on its card, and leaves the queue 2 days after the first one unless it is renewed or corrected. why is what still waits on it, written on the card. Good for 3 more days.",
    inputSchema: { type: "object", properties: { agent: AGENT, id: { type: "string" }, why: { type: "string" } }, required: ["id", "why"] },
    run: (db, who, a) => renewAsk(db, writer(who, a), a.id, a.why) },
  { name: "report_refused", description: "Your own permission check refused a command the person approved (a merge, a deploy, a tag push or anything else). Call this at once instead of stopping, retrying or handing it to another session. command is exactly what was refused, session your window's name as the person knows it (your tmux session or chat name), machine the name of the computer it runs on (or cloud), why the refusal message. The Brain logs it and puts an action ask in the person's queue: open that window, type the command, allow it. When they answer, it comes back to you; run it then.",
    inputSchema: { type: "object", properties: { agent: AGENT, card_id: { type: "string" }, command: { type: "string" }, session: { type: "string" }, machine: { type: "string" }, why: { type: "string" } }, required: ["card_id", "command", "session"] },
    run: (db, who, a) => reportRefused(db, writer(who, a), a.card_id, a) },
  { name: "list_asks", description: "Every ask still waiting on a person, most urgent card first. Check it before asking, so the same thing is not asked twice.",
    inputSchema: { type: "object", properties: { agent: AGENT } }, annotations: { readOnlyHint: true }, run: (db) => listAsks(db) },
  { name: "recall", description: "Search what this workspace already knows: the person's preferences, decisions, rules, facts, and answers they have already given. Call it before ask_person, every time. If the answer is here, use it and do not ask.",
    inputSchema: { type: "object", properties: { q: { type: "string", description: "A few plain words; every word must appear" }, kind: { type: "string", enum: KINDS }, topic: { type: "string" }, client: { type: "string", description: "An enrolled client's key, for what is known about that client (fixes for it, say)" } } },
    annotations: { readOnlyHint: true }, run: (db, _who, a) => recall(db, a) },
  { name: "remember", description: "Keep something worth knowing next time: a preference or rule the person stated, a decision and its reason, a fact about how their business works, or a fix (kind fix: what fixed a problem or a client issue, with title, symptom, product and client, so the next time it happens the answer is in the Library), or an SOP or runbook (kind sop: the standard way a task is done; kind runbook: what to do in a given situation; both need title, the task, and steps, in order). To revise an SOP or runbook, or to record that you reviewed it, save it again with supersedes set to its id: the old version retires and every version stays on record. One thing per entry, written so it makes sense alone. Decisions answered through ask_person are remembered for you; do not add them again.",
    inputSchema: { type: "object", properties: { kind: { type: "string", enum: KINDS }, text: { type: "string" }, question: { type: "string", description: "For kind answer: what was asked" }, topic: { type: "string", description: "The business, product or client it is about" }, title: { type: "string", description: "For a fix: the problem in a few words" }, symptom: { type: "string", description: "For a fix: what the person saw, in their words, so it is found next time" }, product: { type: "string", description: "The product or system, for example Microsoft 365" }, client: { type: "string", description: "An enrolled client's key, when it is about one client" }, steps: { type: "array", items: { type: "string" }, description: "For an sop or runbook: the steps, in order, one short line each (at most 40)" }, owner: { type: "string", description: "For an sop or runbook: who keeps it current, a session or a person" }, review_on: { type: "string", description: "For an sop or runbook: the day to review it, YYYY-MM-DD; 90 days out if not given" }, supersedes: { type: "string", description: "For a new version of an sop or runbook: the id of the version it replaces" } }, required: ["kind", "text"] },
    run: (db, who, a) => remember(db, writer(who, a), a) },
  { name: "sort_capture", description: "Coordinators: set the kind of a card the person sent with Auto from the capture box (check_in lists it in to_sort with set_kind true). Read the words and pick: issue (a problem anywhere), todo, idea, feature (a feature request), problem (a problem with the Brain itself), business or personal (a note, kept in Notes), sop or runbook (first line the title, each next line a step, kept in the Library). Give owner for work that someone should do. A card kind turns the same card into that kind; a note, SOP or runbook is kept and the card closes saying where.",
    inputSchema: { type: "object", properties: { agent: AGENT, id: { type: "string" }, kind: { type: "string", enum: Object.keys(SORT_KINDS) }, owner: { type: "string", description: "The registered agent who does it, for issue, todo, idea or problem" } }, required: ["id", "kind"] },
    run: (db, who, a) => sortCapture(db, writer(who, a), a.id, a) },
  { name: "attach_file", description: "Put a photo, screenshot, video or PDF on a card, so the person sees it there. Never tell a person a picture is in your chat: they read the card, not your session. data is the file in base64 (at most 8 MB); type is image/png, image/jpeg, image/webp, image/gif, video/mp4, application/pdf, message/rfc822 (.eml), application/vnd.ms-outlook (.msg) or text/markdown (.md). A log line past 4000 characters is kept whole as an .md file by add_log itself. text, if given, is a log line the file is shown under. The answer has the file's id; pass it in an ask's files to show it with the ask.",
    inputSchema: { type: "object", properties: { agent: AGENT, card_id: { type: "string" }, name: { type: "string" }, type: { type: "string" }, data: { type: "string" }, text: { type: "string" } }, required: ["card_id", "name", "type", "data"] },
    run: async (db, who, a, env) => {
      const f = await putFileBase64(db, env, writer(who, a), a.card_id, a);
      if (a.text) { const line = await addNote(db, writer(who, a), f.card_id, a.text); await attachToLine(db, writer(who, a), f.card_id, line.id, [f.id]); return { file: f, line_id: line.id }; }
      return { file: f };
    } },
  { name: "get_file", description: "Look at a file on a card: a photo or screenshot comes back as a picture you can see. A Markdown note or a .eml mail comes back as its words. A video or PDF comes back as what it is and where a person can open it. File ids are in get_card's files, and a log line's files are the ones whose log_id is that line's id.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    annotations: { readOnlyHint: true }, run: async (db, _who, a, env) => ({ __content: (await fileForAssistant(db, env, a.id)).content }) },
  { name: "guide", description: "How assistants work on this board together: the lanes, how to claim a card, when to log, how to hand off. Read it once per session before changing anything.",
    inputSchema: { type: "object", properties: { agent: AGENT } }, annotations: { readOnlyHint: true }, run: () => GUIDE },
];

const reply = (id, result) => ({ jsonrpc: "2.0", id, result });
const fail = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

async function one(db, who, msg, env) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return fail(msg && msg.id !== undefined ? msg.id : null, -32600, "not a JSON-RPC 2.0 request");
  const notification = msg.id === undefined;
  const { id, method, params = {} } = msg;
  if (notification) return null;
  if (method === "initialize") {
    return reply(id, { protocolVersion: PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: { name: "brain", version: "0.11.0" },
      instructions: `The shared task board for ${who.tenant}. ${GUIDE_SHORT}` });
  }
  if (method === "ping") return reply(id, {});
  if (method === "tools/list") return reply(id, { tools: TOOLS.map(({ run, ...t }) => t) });
  if (method === "tools/call") {
    const tool = TOOLS.find((t) => t.name === params.name);
    if (!tool) return fail(id, -32602, `no tool named ${params.name}`);
    const args = params.arguments && typeof params.arguments === "object" ? params.arguments : {};
    // Before anything is read or run (src/readonly.js). check_in writes too, so the answer says what to use instead.
    const closed = readOnly(env);
    if (closed && !(tool.annotations && tool.annotations.readOnlyHint)) return reply(id, { isError: true, content: [{ type: "text", text: `${closed} Use list_cards, get_card, recall or export_board. Do not try this again; tell your person.` }] });
    try {
      // The agent a write names must be registered, so a typo cannot pass as somebody. check_in says so itself.
      if (tool.name !== "check_in" && args.agent !== undefined && args.agent !== null && args.agent !== "") {
        if (typeof args.agent !== "string" || args.agent.trim().length > 120) throw new HttpError(400, "agent: your agent name");
        if (!(await db.first("SELECT id FROM agents WHERE tenant_id = ?1 AND name = ?2 AND removed_at IS NULL", args.agent.trim()))) {
          throw new HttpError(400, `agent: no agent named ${args.agent.trim()}; pass the name you checked in with (list_agents gives the names)`);
        }
      }
      const out = await tool.run(db, who, args, env);
      if (out && Array.isArray(out.__content)) return reply(id, { content: out.__content });
      return reply(id, { content: [{ type: "text", text: typeof out === "string" ? out : JSON.stringify(out, null, 2) }] });
    } catch (e) {
      if (e instanceof HttpError) {
        const extra = e.extra && e.extra.current ? `\nThe card now:\n${JSON.stringify(e.extra.current, null, 2)}` : "";
        return reply(id, { isError: true, content: [{ type: "text", text: e.message + extra }] });
      }
      throw e;
    }
  }
  return fail(id, -32601, `no method ${method}`);
}

/** A JSON-RPC message or batch. Returns the body to send, or null for 202. */
export async function mcp(db, who, payload, env = null) {
  if (Array.isArray(payload)) {
    const out = [];
    for (const m of payload) { const r = await one(db, who, m, env); if (r) out.push(r); }
    return out.length ? out : null;
  }
  return one(db, who, payload, env);
}
