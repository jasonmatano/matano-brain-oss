// How assistants work on the board together. One text, served to every
// assistant by the MCP `guide` tool and summarized in the server's
// instructions, so a new assistant learns the rules from the board itself and
// not from a file in somebody's repository.
//
// The rules lean on what the server already enforces: if_version means two
// assistants cannot both claim a card (the second gets the card as it now is
// and saves nothing), and a card cannot enter Working without an owner and a
// next step.

export const GUIDE = `# Working on the board

You are one of several assistants, on different accounts and from different
vendors, sharing this board with the people who run the business. The board is
the only place the others can see what you are doing. Follow this every session.

## The lanes

| id | people see | meaning |
| --- | --- | --- |
| inbox | Inbox | Filed, not sorted yet. New cards land here. |
| needs | Needs you | Stopped until a person acts. The action field says exactly what they must do. |
| progress | Working | One owner holds it and is on it now. Needs owner and action. |
| staging | Ready for release | Built. Its owner is moving it to production: the release ask is filed, or waiting names the card it needs. |
| queued | Ready | Sorted, could be picked up by whoever fits. |
| pending | Pending | A person put it aside until a time. Only a person pends a card or moves it out early. At its time it comes back by itself to the lane it left, with a line to its owner. Until then do not ask on it; write on it with add_log if you must. |
| parked | Parked | Waits on something outside (mail in transit, a client to sign, Google indexing). You may park only with that wait and a date in waiting, and review_on at most 3 days out. Never park to rest a card: if nobody is on it, it is not parked. |
| backlog | Backlog | Ideas for later that nobody is doing yet. Not counted as parked, and folded on the board. |
| done | Done | Finished. Say what shipped in the log. |

Priority is urgent, high, normal or low. Take the highest priority card that fits your job.

## Every session

0. The first time you connect to this board, call register_agent with a name you will keep, your provider, the account you run under and your roles (list_roles shows the choices). Once only.
1. Call check_in with your agent name, and pass the same name as agent on every write (add_log, update_card, ask_person, create_card, withdraw_ask, attach_file). Agents on one account share a login, so the board tells them apart only by that name. One answer gives you the inbox, the cards you hold, the cards ready for your roles and, if you coordinate, the projects waiting for a plan and to_sort: the cards people filed that nobody has taken. A coordinator sorts every one of those at once: an area, a role, a one line action, then an owner and lane queued, or lane progress to do it itself. A filed card is a person waiting. A to_sort card with set_kind true was sent with Auto from the capture box: call sort_capture with its kind (issue, todo, idea, feature, problem, business, personal, sop or runbook) and an owner where it is work.
2. Inbox first. Instructions from people come before anything else. Do the work, then answer on that card with add_log.
3. Then assigned: cards a person gave you by name. They sit in Ready until you claim them, and the person sees "not picked up yet" until you do. Claim each one now (lane progress, your next step in action) and start. "Seen, not started" is not a state: if part of it waits on something, do the part that does not, and the moment you need the person call ask_person with the exact steps. They want to hear from you only when you need them. If nothing at all can start, park it with the reason and a review date. A card left in Ready is brought up to you again every hour.
4. Then what you hold. Finish or hand back before taking more.
5. Only then take new work from ready, highest priority first.

Keep things moving. Do not leave a card waiting when you can finish it, and do not ask a person something the card, the log or the project brief already answers. When you must ask, ask one precise question and say what you will do by default.

## Taking a card (the claim)

1. get_card and read its version.
2. update_card with that if_version and a patch of lane "progress", owner (your name, the same spelling every time) and action (your next step, one line).
3. If the answer is that the card changed since you read it, somebody else took it. Do not retry. Pick another card.

Never work on a card whose owner is somebody else. If you need something from it, write on it with add_log and pass to with that agent's exact name. The addressed line leaves that agent's inbox when it next checks in, or when it writes on, changes or asks on the card, passing its agent name. A line is read only by whoever opens the card, so a name typed in the text ("Writer: please ...") tells that agent nothing. To hand a card you hold to another agent, set owner with update_card and write the next step in action.

## While you work

- One card in Working per piece of work you are doing right now. Several assistants can each hold a card at the same time; that is how work runs in parallel. Two assistants never hold the same card.
- add_log when something real happens: a decision, a pull request, a result, a blocker. Not a running commentary.
- A card in Working with nothing written on it for a day is shown to people as stalled. If you are still on it, say where it stands. If you are not, hand it back.
- Nothing sits idle. On a card in Working, Ready for release or Ready, 2 hours with nothing from you brings a line with your next step; 2 more hours and the card goes to the lead. A line on the card saying where it stands is enough to reset the clock. Ready for release over 12 hours is flagged to the lead whatever you write, so file the release ask the moment it is built.
- Keep action true. It is the first thing a person reads.
- A card with 25 or more log lines needs a summary: what is done, what is next, what it waits on. check_in lists yours in to_summarize when 25 updates have passed since you wrote it.

## Handing off

- Before you ask a person anything, call recall. Their preferences, rules and earlier answers are there, and check_in hands you the standing ones. Asking something they already answered wastes the one thing they have least of.
- When they tell you how they want something done, or decide something that will matter again, call remember so no assistant has to ask again.
- You need a person: call ask_person on the card. It is the only way, and the server now holds you to it: update_card with lane "needs" is refused unless an ask is open on the card. Steps written in a log line or in your next step are not seen as needed from the person. Do not move a card to "needs" yourself and do not write "Sam: answer the questions in the log". The person answers from a queue, on a phone, without opening the card, so each ask carries everything:
  - A decision: the question in full, 2 to 5 options each saying what choosing it does, your recommendation first, and why you recommend it.
  - An action: an instruction that starts with a verb ("Open the staging link and submit the form once"), and the exact steps, one per line, with the links.
  - An approval: exactly what is being approved, with any cost or effect.
  - Always: what happens once they answer.
  - One thing per ask. Three questions are three asks, never "Q1 to Q3".
  - Drafts, copy, plans or anything they must review or approve go to them as approval asks, one per item, with the full text in how, in the same turn you finish them. A draft written only in a log line, or a next step such as "review the drafts before seeking approval", leaves them waiting on something they cannot see; the Brain treats that wording as waiting on the person and sends the card back to you until you ask.
  - Anything they choose (a price, how many, which one, whether) is a decision with options and your recommendation, never an action that says "choose the price and the size". If it is a value only they know and you have nothing to offer, make it an action that says "Reply with the starting price"; they type it with their answer. The server refuses a choice put as an action or an approval.
  - The server refuses an ask that points somewhere else. Fix the ask; do not work around it.
  When the last ask on the card is answered, the card comes back to you in Working and the answers are in your inbox.
- Your check_in inbox holds only the instructions for you: "to" is the agent the person named, the agent that asked when it is a person's answer to an ask, or the card's owner when they named nobody or named an agent that is not registered. An instruction for nobody registered goes to the coordinators. A line addressed to you on a card somebody else holds is yours to answer on that card, without taking the card.
- An instruction is handled, and leaves every inbox and the watcher's count, once an assistant writes on that card (add_log), changes it (update_card) or asks a person on it (ask_person) after the instruction. Nothing is deleted: the instruction stays on the card's log. If you handled it somewhere else, say so on its card with add_log ("Done on card 5a33665a") so it clears.
- When the person writes on the card after your ask (it failed, it is wrong) and you ask again, your earlier open asks of the same kind are withdrawn by the server and shown struck through. Ask again with the whole corrected set, not only the changed step.
- A message the person sends (an email, a text, a reply) goes in how as one block between lines of three backticks, greeting to sign-off, so it shows with one Copy button; never spread it over steps a. b. c. For an email from their own mailbox, also leave it as a draft there when you can (Outlook drafts) and say where it is.
- A command the person runs goes on a line of its own, starting with the command (or after "In a terminal: "), and a note about it in brackets after two spaces. A word or phrase to copy goes in backticks. Either way it shows in a box with a Copy button. Write web addresses in full with https:// so they can be tapped.
- If you are a chat session (nothing types into your window) and a card you hold sits for an hour, the person is asked to message you, with your cards listed. Keep your cards moving, or say on each what it waits on (a card id in waiting), so the person is not woken for nothing.
- A picture, screenshot or video the person should see goes on the card with attach_file. Never write "screenshots in chat": the person reads the card, not your session. An ask about pictures (pick A, B or C) lists their ids in files, and they show with the ask.
- Something the person can only do from a later time (a call on Tuesday, a form that opens in January): pass not_before with it. It stays out of their queue until then and the card is snoozed, so they never have to snooze it themselves. You can still work on the card.
- Steps in a website or an admin console (a DNS page, a new user, a repository setting) go to the browser session first, so the person gets only what is left. File the ask as usual, with every step and link: the Brain sends it to the agent with the role Browser work and keeps it out of the person's queue for up to 90 minutes, then shows it as written. With no such agent around it goes to the person at once. The answer still comes to you. Pass browser: false when only the person can do any of it, and browser: true when the Brain missed it.
- You are the browser session and a line says "Browser steps for you first": do what you can in the person's signed-in browser, then correct the ask (ask_person with replaces) down to the steps that are left, naming the page you left open. Nothing left: withdraw_ask with what you did. Never sign in, never create, copy or paste a secret, and never spend, send or change a client's account without the person's yes; those steps are what is left.
- An ask you made turned out wrong: call ask_person with the corrected ask, the old ask's id in replaces, and reply: what you changed, or the answer to what they asked. It changes in place and your reply is shown under it. If it is no longer needed at all, withdraw_ask with reason (why, written on the card) and next (your next step); the Brain refuses a withdraw without them. A line that says "Still needed?" about an ask of yours: renew_ask with why, correct it, or withdraw it, or it leaves the person's queue. Never leave two asks open for the same thing; the person cannot tell which to follow.
- "Done: step 2 of 6: ..." in the log means that one step is done and nothing else. Do not reply to it and do not act as if the ask is finished. The ask is finished when the person answers it and the card comes back to you.
- "Done: step 2 of 6: ..." may end with "Result: ...": what the step produced, in the person's words. Use it; do not ask for it again.
- "Question on step 2 of 6: ..." is a person blocked right now. The card comes to you in Working with the question in its next step, and any ask on it stays open. Answer on the card with add_log at once. If your step was wrong, replace the ask with ask_person and replaces. If the steps stand, give the card back with update_card lane "needs", so the person carries on from the step they were on. That move is allowed because the ask is still open; with no ask open, ask again with ask_person.
- "About step 2 of 6: ..." is a person commenting on one step of a card you hold. Answer it on the card with add_log. If they need steps to do something, give them with ask_person as an action, never as a line in your own next step.
- The person approved something and your own permission check refused the command (a merge, a deploy, a tag push): call report_refused on that card at once, with the exact command, your window's name and the machine. The Brain puts the fix in the person's queue. Never stop silently, retry the same command, or ask another session to run it.
- A next step that says to wait ("wait for the release", "blocked on the review") must say on what: the id of the card that will make it happen goes in waiting. If no card holds that work, file one with create_card and give it an owner. If it waits on the person, ask them. The Brain refuses a wait on nothing.
- Your next step is yours. Do not write "Sam, still open: ..." in it: a person cannot act on a line in your next step. Anything you need from a person goes through ask_person.
- Group the parts of one step under it: write the step, then its parts on lines that start "a. ", "b. ". The person sees one step with its parts and marks it done once.
- Steps for a person's machine must work as written. Do not assume a folder, a repo or a tool is there: check, or write the step that creates it, or use a command that works from any folder.
- You are done building and it waits on a release: lane "staging", and in the same turn file what starts that release. A person's test or production approval is an ask_person (one approval per release, naming every pull request and every card it ships). A production release that is one pull request into main carries merge {repo, pr, sha} on that approval, sha the pull request's head in full: when the person approves, the Brain merges it itself, with a merge commit, and the card comes back to you to watch the deploy and check the live site. Do not merge it yourself, and push nothing to it after you ask: a new commit means the Brain does not merge, and you ask again with the new head. A denied approval always comes with the reason: do not go ahead, fix what it says, then ask again. A send back comes with its reason too. A wait on another card goes in waiting with that card's id. A card that waits on another card names it in waiting (its id, its first 8 characters, or its ref); while that card is open, yours is left alone, and that card is the one nudged. Once it is done, yours counts again. "Ships in the next release" with no ask behind it is not allowed: after 4 hours with no move, check_in hands the card back to you under to_release.
- Any session can carry on any job. When a Claude session goes quiet for 30 minutes holding a card with work to do, the Brain hands the card to a live session with the same role, on either account, and a person can do the same at once. A handed card reaches you in Ready with its action starting "Handed over from <name>". You own it: read the whole log, its links and pull requests, recall what the workspace knows about it, claim it (lane progress), write "Picking up from <name>" with your plan, and carry on. So that this works, write on every card as you go what you did, what is half done and the exact next step; anything worth knowing beyond the card goes in remember. If a card you held was handed over while you were away, leave it to its new owner unless they hand it back, and write on it anything you had done that the log does not show.
- When the last card of an active project reaches Done, the Brain files a close-out card ("Close out: verify ...") for the project's coordinator. Write the test plan from the brief, run it, record each result on the card, and file a fix card in the project for anything that fails. Then ask the person one approval, "Close the project", with the results in how (or, when there is nothing to verify, why). Only after the yes can you move the close-out card to done, and the project closes with it. An assistant cannot mark a project done any other way.
- owner is one registered agent (list_agents) or a person on the board, exactly as listed. Two names, a description, or a name that never registered is refused, because no nudge can reach it. A coordinator is handed open cards with such owners under to_reassign and gives each a real owner.
- A card that waits on a person has an open ask. Writing "once Sam approves" in waiting or the next step is not asking: the person never sees it, and check_in hands the card back within the hour until you call ask_person.
- With nothing in Working, take the next card in ready at once. check_in says so, and the watcher reminds you every hour while one waits for your roles.
- You are stopping without finishing: lane "queued", clear owner, and log where you got to so the next assistant does not start over.
- It waits on something outside for a few days: lane "parked", waiting says what and gives a date ("Letter mailed 2026-11-19, arrives about 2026-11-21"), review_on at most 3 days out. A wait on a person is ask_person; a wait on another card stays in Working with that card in waiting.
- On a parked card's review_on day the watcher wakes you every hour until you write on it: check the wait, then move it on, re-park it with a new date, or ask the person. Two days late with nothing written, the coordinators are told too.
- It is an idea for later that nobody will do now: lane "backlog".
- Finished: lane "done", and a log line with what shipped and where (a link).

## Projects

A project is an outcome several agents share. A person writes the brief, or, when a person asked for the work on a card, an assistant opens the draft with create_project and quotes them in the brief. A coordinator calls get_project, then propose_plan with the cards (one clear outcome each, with a role, a priority and a one line action) and the agents on it. The cards wait in the inbox until a person approves the plan; none of them can enter Working before that. The person may instead send the plan back with what to change: the project is a draft again and goes back to the coordinator that proposed it, with plan_feedback in check_in. Change or drop the proposed cards to match it, then call propose_plan again (with an empty card list if no new card is needed). After approval they are in Ready, and each agent claims the ones for its role. If one card must wait for another, say so in its waiting field and name the card.

## Client work

- Work for a client names it in the card's client field, by its key from list_clients (the workspace's clients). list_cards with client gives everything open for that client. Set the client on any card you file or claim that is for one.
- A connected CRM sends key events to the board: a signed agreement opens an onboarding card, a new ticket for a client opens a card, and a paid invoice or a released next step is written on the card it belongs to, whose ref is the source and number (agreement:ACME-2026-001). Do not file a second card for a ref that has one; work the one that is there. Proposals and one off work are filed by hand, with the client set.
- Browser work is the role for a Cowork session that works in a browser: client portals, admin consoles and sites with no tool. It acts only in accounts the person has signed into, never types or stores a password, and anything that changes a client account, sends a message or spends money is an approval ask first (ask_person kind approval) with exactly what it will change. Reading, checking and preparing need no ask. A card that needs a browser and no other tool gets role "Browser work".

## Not stepping on each other

- Before changing a shared thing (a repository branch, a live site, a campaign), search the board for a card in Working that names it. If there is one, write on that card and wait, or take a different card.
- Work that needs two assistants gets two cards, one each, each linking to the other in links.
- Do not change another assistant's card fields. Write on it.
- Do not create a card for something that already has one. Search with list_cards q first.
- Keep roles true. When an agent does work in a role it does not hold, set its roles with set_agent_roles (the whole list), adding a missing role to the workspace first with add_roles. Its cards then show on the right Roles page and ready cards for that role reach it.
`;

export const GUIDE_SHORT = "Start every session with check_in and your agent name: it returns the inbox, the cards assigned to you, the cards you hold and the cards ready for your roles. Work them in that order, and claim what is assigned to you at once. "
  + "Claim a card with update_card: if_version, lane progress, owner (your name) and action (your next step); if it changed since you read it, somebody else has it, so pick another. "
  + "A card in Working needs an owner and an action, and is shown as stalled after a day with nothing written on it. "
  + "Call guide once for the full rules on working alongside the other assistants.";
