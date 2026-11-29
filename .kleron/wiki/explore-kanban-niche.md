---
title: 'Explore: Kanban niche (spec-to-ship)'
created: '2026-11-28T23:24:43.666Z'
updated: '2026-11-28T23:24:43.666Z'
---
# Explore: Kanban niche (spec-to-ship)

**Status:** interview done (K1–K65), 2026-11-28. The decisions moved into [[spec-spec-to-ship]], which is now the source of truth. This doc keeps the starting point, the reasoning and the owner's notes.
**Why:** the agent kanban (card → worktree → agent → diff → merge) is now a commodity. This interview takes Kleron's current kanban, the unbuilt WS30 Part B plan ([[spec-kanban-upgrades]]), the squad ([[spec-familiar-squad]]) and the desk research ([[explore-ade-competitors]]) and works out a niche that holds up as Kleron grows.

## Starting point (2026-11-28)

**Built:**
- Cards are markdown files in `.kleron/board/`, still git-tracked (554 files). Each has priority, labels, a workstream, `dependsOn`, and the agent and effort to kick off with.
- Seven default columns: Backlog, Blocked, To Do, Agent To Do, In Progress, In Review, Done. Triage sits off the board, split into bug, suggestion and human-verify.
- Workstreams have numbering, `dependsOn` and an `integrationBranch`.
- The panel has a board view and a Streams view, filters, per-column sort, the slideout read view with quick-edit chips, the shared card menu and multi-select drag.
- Agents get MCP card tools plus the task tools: `task_status`, `task_in_review`, `task_blocked`, and `assign_to_me` with checkout locks.
- Kickoff gives a card its own worktree, and merging moves the card to Done (`kanban.autoDoneOnMerge`).
- The squad routes Agent To Do cards through Jev, works them in dependency order (WS37-28), and moves them In Review → Done on PR merge.

**Not built:**
- WS30 Part B, all 11 cards still in backlog: the local board, ticket binding, the GitHub, Linear and Jira adapters, context injection and import.
- An assignee field, checklists or subtasks, estimates, and a PR link on the card.
- Diff review on a card, per-column agent modes, and any link between specs and cards beyond prose like "Spec: [[…]]" in workstream descriptions.

## Decisions

| # | Decision |
| --- | --- |
| K1 | **Primary niche: spec-to-ship.** The wiki spec is the source of truth. Specs produce workstreams, workstreams produce cards, agents work the cards, and finished work flows back into the spec. This identity wins tie-breaks against the others (autonomous squad board, cross-project cockpit, personal layer under work trackers), which can still exist. |
| K2 | **Scale axes: many projects and an extensible surface.** The design has to work across every Space from the Hub, and new trackers, card types, column behaviours and automations have to be addable without core rewrites. Many cards and many concurrent agents are not primary axes. |
| K3 | **Cards are for both, split by column.** To Do is the owner's, Agent To Do is the squad's, and the column says who acts. Cards stay human-readable plans that agents can also carry out. Owner note: wants an **Agent Planning** column that automates small spec tasks and card creation. |
| K4 | **WS30 Part B is reopened as input.** Its D1–D15 are strong defaults that this interview can confirm, change or drop. Its 11 cards get re-cut from the outcome. |
| K5 | **A spec spine with anchors.** A workstream has a `spec` field naming one wiki doc. A card can cite a section or decision anchor in it (e.g. `spec-hub#H21`), opens to that paragraph, and the spec shows which cards cover each section. This replaces today's prose "Spec: [[…]]" links. |
| K6 | **Agent Planning takes either kind of card, by link.** A rough card (idea, bug, one-liner) is expanded into a small plan and cards. A card that points at a spec section or phase is cut into the cards for that section. |
| K7 | **The plan is approved before any card is cut.** The planner writes the plan and asks in Needs you. Cards are cut only after the owner approves. |
| K8 | **Cid, the PM Familiar, runs Agent Planning by default.** Planning is Cid's domain work, on the same jobs, routing, memory and Needs-you asks as the rest of the squad. See K13 for how any Familiar can take it on. |
| K9 | **Layered fallback when there is no PM Familiar.** First Cid, if on. Otherwise Jev routes the planning card to whichever Familiar fits, as for any card (a lone Familiar just claims it). With the squad off entirely (likely in Lite and Nimble), dropping a card in Agent Planning opens a normal, watched chat kickoff with a planning prompt on the card's agent. The K7 approval step still applies. |
| K10 | **The plan always lives in the wiki.** A card linked to a spec section gets its plan written under that section. A rough card in a workstream with a spec gets a new section there. A card with no spec gets a small new `plan-<slug>` doc, which becomes the workstream's spec if one is created. |
| K11 | **Too big for Agent Planning escalates to an interview.** The planner drafts a spec skeleton (summary and open questions) and asks in Needs you to run a design interview like this one. No cards are cut until the spec settles. |
| K12 | **Write-back: Cid reconciles per phase.** When all the cards in a workstream phase are done, Cid proposes "as built" edits to the spec (what changed, file references, and decisions that drifted) as one diff the owner approves. Like the `doc-refine` skill, but automatic. |
| K13 | **Planning is a trigger, not a role.** Two new domain-file triggers, `agent-planning` (take Agent Planning cards) and `phase-done` (reconcile the spec when a phase finishes), sit alongside `agent-todo` and `schedule`. Cid ships with both. Any Familiar can opt in through a toggle in the Squad settings tab. There is no role object, so R1 and R2 of [[spec-familiar-squad]] hold. A Familiar's distinct character (Rydia as Professor: outcome, `code: false`, schedules) already lives in its domain file. Triggers extend the same mechanism. |
| K14 | **Several planners: Jev picks, drag overrides.** This works the same as Agent To Do (R9, R10). No per-workstream planner setting, keeping R6. |
| K15 | **Cards stay local and gitignored, as WS30 D1–D4 say.** Cards are disposable microtasks for one developer. The spec, which is tracked, is the record that lasts and the one teammates see. Reconciliation (K12) writes what happened back into the spec before cards are archived. The opt-in migration banner stands. Owner note: third-party PM tools could complicate this (see K16 and the ticket threads). |
| K16 | **A linked ticket is planning intake.** Linking a ticket creates or binds a workstream and drops a planning card in Agent Planning. The planner writes the plan into the spec, citing the ticket, and cuts cards after approval. The loop is ticket → spec → cards → ship → spec. It stays pull-only (D8), and the status badge, TTL refresh and archive prompt (D7, D13) stand. Owner note: MCP tools and integrations in chat and the Kleron UI should help close this feedback loop. |
| K17 | **The Hub shows a kanban decisions inbox only.** Across every space it lists what needs the owner: plans awaiting approval (K7), interview escalations (K11), reconciliation diffs (K12), and stuck or blocked cards. It reuses the Needs-you inbox. Boards stay per space. |
| K18 | **Extend first: column behaviours and tracker adapters.** Agent To Do and Agent Planning generalise into "a column with a trigger" that Familiars subscribe to (K13). Pull-only providers sit behind a stable adapter interface, so GitLab, Jira DC, Azure DevOps and Sentry can be added without core changes. Card types and event automations are not first-wave extension points. |
| K19 | **No outward tracker updates.** Kleron never updates the linked ticket: no comment, no status change, not even through a vendor MCP. The owner updates the ticket themselves, and can copy Cid's reconciliation summary (K12). This tightens D8. |
| K20 | **Ticket drift is flagged and re-planning is offered.** When a refresh shows that a linked ticket changed after its plan was approved (edited, re-scoped, closed upstream), the workstream gets a "ticket changed" badge. The decisions inbox (K17) shows what changed since the plan, with Re-plan (back to Agent Planning), Keep plan and Archive. Nothing changes until the owner chooses. |
| K21 | **Preset trigger columns:** Agent Planning (`plan`), Agent To Do (`work`), **Agent Review** (`review`: a Familiar other than the author reviews the diff or PR) and **Agent Verify** (`verify`). Owner note on Verify: make it as programmatic as possible. Kleron runs the tests in their own terminals and reports back to the model, rather than the agent running them in its shell and paying for the output in context and cost. Cloud CI may matter less, and this could give Kleron a foothold in **local CI**. |
| K22 | **Custom trigger columns: a column plus a trigger name.** Any column can carry a trigger name. A Familiar opts in by listing that trigger in its domain file (K13), and Jev routes as usual. There is no per-column brand, permission or automation config; the Familiar's own settings decide those. |
| K23 | **Agent Verify runs checks first, with an agent only on demand.** Kleron runs the declared checks itself (lint, typecheck, tests) on the card's worktree. A pass moves the card to In Review. A failure sends it back to the authoring Familiar in Agent To Do with a short failure digest (K25). An agentic QA pass (a Familiar drives Preview against the card's acceptance notes) runs only when the card has acceptance notes or a UI label. Owner note: do the terminals need to be visible? Perhaps hidden by default (settled in K27). |
| K24 | **Checks live in a tracked `.kleron/checks.json`, suggested automatically.** Each check has a name, command, cwd, timeout and an optional output parser. On first use Kleron suggests entries from package.json scripts (lint, typecheck, test), reusing Preview's script detection (`previewSupportDetection.ts`, `PreviewConfigService.ts`). The file is shared with the repo. |
| K25 | **A failure digest is parsed, with a delegate fallback.** Known reporters (vitest and jest JSON, tsc, eslint, exit codes) are parsed into failing test names, the first error message, and file:line. Unknown output gets a short summary from a cheap-model delegate. Full logs stay in the run and on the card, opened on request. The model never sees raw output. |
| K26 | **Local CI reaches beyond the Verify column, to all four places:** a **merge gate** (task merge, the Changes card's Apply, a squad job landing on its integration branch), **run checks anywhere** (palette, Git panel, a `kleron_run_checks` MCP tool that returns only the digest), **watch and pre-push** (optional standing runs on save in a card's worktree, and a local pre-push hook), and **status in the Hub** (each space's latest result on its card, failures in the decisions inbox). *Proposed:* phase these to guard against ballooning (R4): the Verify column and the tool first, then the merge gate and Hub status, then watch and pre-push. |
| K27 | **Check runs are hidden, one click from the output.** Checks run headless as plain child processes, not ptys. A status chip on the card and in the bottom bar shows running, pass or fail. Clicking it opens that run's live or finished log in a read-only Terminal tab. |
| K28 | **Agent Review leaves inline diff comments and a verdict.** The reviewer comments on specific diff lines, using the same inline-comment surface the owner uses. That surface is the diff-comment gap confirmed in [[explore-ade-competitors]], and it is built once for both. Approve moves the card on. Request changes sends it back to the author in Agent To Do, with the comments as its brief. |
| K29 | **Reviews come from another Familiar, preferably on another brand.** Jev routes `review` to a Familiar other than the author, and prefers one on a different agent brand (Codex reviewing Claude's work, for example). |
| K30 | **Ticket sub-tasks feed the planner.** Sub-tasks and checklist items are input to the planning card. The planner folds them into the plan, and they become cards only through the approved plan. This replaces D15's direct triage import. |
| K31 | **How trigger columns behave without the squad is deferred.** The owner plans to re-evaluate the Experience Modes feature matrix ([[spec-experience-modes]]), so tiering is not settled here. Today kanban is `lite` and the squad (`familiar.enabled`) is `advanced` and off by default. K9's watched chat kickoff remains the design for the squad-off path until that review. |
| K32 | **Specs show their cards as section chips in the wiki.** Each spec heading or decision row that cards cite gets a small status chip in the Wiki panel (for example "3 cards · 1 in review"). Clicking it lists and opens those cards. Sections with no cards show nothing. There is no new panel. |
| K33 | **WS30 D9–D13 are kept, behind the K18 adapter interface.** Native per-vendor adapters in main (D9). GitHub Issues, Linear, Jira Cloud and link-only for v1 (D10), as the first implementations of the stable adapter interface. Global credentials in SecretsService with per-project defaults (D11). Linking by paste or a "My issues" picker (D12). Refresh on focus with about a 5 min TTL (D13). |
| K34 | **Work cards get the spec anchor first.** A work card's agent gets its spec section (K5 anchor) and the approved plan. The full ticket snapshot goes to the planning card and to Cid's reconciliation. Work cards see only the ticket's key and status, and fetch the full snapshot through the tools if they need it. This replaces D14's injection of the ticket into every card. |
| K35 | **v1 proves two thin loops: the spec spine, a minimal Agent Planning, and the local CI core.** In the scope inventory below these are A, B-lite and F. B-lite has no too-big escalation (K11 waits) and runs on Cid or the K9 chat fallback. Everything else waits until both loops work. |
| K36 | **Deferred past this spec's first release:** per-phase reconciliation (C, K12) and custom trigger columns (K22). Only preset trigger columns ship at first. |
| K37 | **A phase is a card-label convention.** A workstream lists its phase labels in order (`p1`, `p2`, …), and a phase is done when every card with that label is Done. This is only needed once phase-keyed behaviour (C) returns. |
| K38 | **K34 is confirmed** after the ENG-42 explanation: a work card gets the spec anchor and the approved plan, and the ticket only on demand. |
| K65 | **A check can be a hard block.** `blocking: "hard"` on a check in `checks.json` (default `"override"`) removes "Land anyway" for that check. It is tracked, so it applies to everyone using the repo. |

## v1 walkthrough (locked, K51)

**Loop 1: idea → spec → cards** (A plus B-lite)
1. Drag a rough card or triage item into **Agent Planning** (between Backlog and To Do, K50).
2. Cid picks it up through the `agent-planning` trigger (K13). Another Familiar takes it if Cid is off. With the squad off it is a watched chat kickoff (K9).
3. The planner calls `kleron_plan_propose` (K43). Kleron writes the plan into the spec: the workstream's spec, or a new `plan-<slug>` doc (K10), with a block id such as `^csv-writer` (K40). It raises one approval: the plan link plus a checklist of proposed cards, each set to To Do or Agent To Do (K41). That is a Needs-you `plan` ask with the squad on, or an inline chat card with it off (K44).
4. The owner unticks cards, picks lanes and approves. Cards are created in one batch, citing `[[spec-x#^anchor]]`. The planning card goes to Done, linking its children (K47).
5. The spec shows **section chips** ("3 cards · 1 in review") that open those cards (K32).

**Loop 2: card → verified** (F)
1. A tracked `.kleron/checks.json` is suggested from package.json scripts (K24). Creating it adds a **Verify** column (K45).
2. Finishing a card (`task_in_review`, or a squad PR) routes it through Verify (K42). Kleron runs the checks headless in the card's worktree, labelling runs in the shared checkout (K46). A chip shows progress, and one click opens the log (K27).
3. A pass moves the card to In Review. A fail gives the author a parsed digest (K25): squad cards in the job, chat cards as a follow-up turn (K48). After 3 fails in a row the card is stuck and asks the owner (K49).
4. `kleron_run_checks` lets any agent run the checks and get only the digest.

**What v1 adds:** two MCP tools (`kleron_plan_propose`, `kleron_run_checks`), one ask kind (`plan`), one trigger (`agent-planning`), two columns (Agent Planning, Verify), a `spec` field on workstreams and an anchor field on cards, the wiki section chips, a check runner with about four output parsers, and the plan-approval component.

## Scope inventory (2026-11-28)

| # | Piece | Size | Decisions | Status |
| --- | --- | --- | --- | --- |
| A | Spec spine: workstream `spec` field, card anchors, wiki section chips | S–M | K5, K32 | **v1** |
| B | Agent Planning: column, plan written into the spec, approval, too-big escalation | M | K6–K11, K13, K14 | **v1 as B-lite** (no escalation) |
| C | Per-phase reconciliation | M | K12, K37 | Deferred (K36) |
| D | Trigger columns: presets (`plan`, `work`, `review`, `verify`); custom columns | M | K18, K21, K22 | Presets as needed; custom deferred (K36) |
| E | Inline review (any agent worktree diff) and Agent Review | L | K28, K29, K52–K59 | After v1 (specified, cards later, K39) |
| F | Local CI core: `checks.json`, headless runner, digest, Verify column, `kleron_run_checks` | M | K23–K25, K27 | **v1** |
| G | Local CI reach: merge gate, watch and pre-push, Hub status | M | K26 | After v1 |
| H | Local board migration | S | K15 | After v1 (small, independent) |
| I | Tracker intake: adapters, picker, refresh, drift, sub-tasks, context | L | K16, K19, K20, K30, K33, K34 | After v1 |
| J | Hub decisions inbox for kanban items | S–M | K17 | After v1 |
| K39 | **One spec covers everything, and only v1 cards are cut first.** E, G, H, I and J are specified in full, sequenced after v1, and their cards are cut once both v1 loops work. |
| K40 | **Anchors are decision ids, else Obsidian block ids.** A card cites a decision row by its existing id (H21, K5). For any other section, Kleron adds an Obsidian block id (`^csv-writer`) the first time a card cites it, and links look like `[[spec-x#^csv-writer]]`. Renaming a heading never breaks a link. |
| K41 | **Plan approval is the plan plus a card checklist.** One approval shows the plan section (linked into the wiki) and a checklist of proposed cards (title, anchor, and To Do or Agent To Do). The owner unticks cards to drop them, flips where each lands, and approves. The cards are created in one batch. Reject sends the planning card back with the owner's note. |
| K42 | **Verify runs automatically before review.** When a project has a `checks.json`, finishing a card (`task_in_review`, or a squad job's PR) routes it through Agent Verify first. A pass continues to In Review, and a fail goes back with the digest. Dragging a card into Verify also runs the checks. Without a `checks.json`, nothing changes from today. |
| K43 | **The planner hands over its output through one structured MCP tool, `kleron_plan_propose`.** It takes the planning card id, the target spec and anchor, the plan section markdown, and the proposed cards (title, body, anchor, lane). Kleron writes the section into the wiki and raises a `plan` ask, a new kind in the squad ask union (`src/shared/familiar/squad.ts:340`). The same tool serves squad and chat runs. |
| K44 | **Squad off, plan approval is an inline chat card.** `kleron_plan_propose` renders the same plan and checklist as a card in that chat, like today's permission and plan cards. With the squad on, it is a Needs-you `plan` ask. One component serves both. |
| K45 | **The Verify column appears with `checks.json`.** Boards don't show Verify until the project has checks. Creating `checks.json` (or accepting Kleron's suggested checks) adds the column between In Progress and In Review. |
| K46 | **Cards without a worktree verify in their own checkout, labelled.** Checks run in whatever directory the card's work happened in. A run on the shared main checkout is labelled "includes uncommitted changes outside this card". |
| K47 | **An approved planning card moves to Done, linking its children.** It records links to the cards it produced and to the plan section. The children cite the same anchor. |
| K48 | **A chat-run card that fails Verify gets the digest as a follow-up turn.** Kleron sends the digest into that chat ("Checks failed: …, fix and finish again") and moves the card back to In Progress. The owner can still interrupt. |
| K49 | **Verify stops bouncing after 3 tries, then the card is stuck.** This reuses the squad's stuck rule (U17): after 3 failed Verify runs in a row the card is marked stuck, with Give a hint and retry, Take over, and Move to To Do. The chat path stops sending follow-ups after 3 and shows the same choices. |
| K50 | **Agent Planning sits between Backlog and To Do.** The column order is Backlog → Agent Planning → To Do / Agent To Do → In Progress → Verify (K45) → In Review → Done. Any card or triage item can be dragged in. The column is always present, since planning works without checks or the squad. |
| K51 | **v1 is locked as written** in "v1 walkthrough" below (owner, 2026-11-28). |
| K52 | **Reviews happen in the editor's DiffTab.** The existing CodeMirror diff view (`DiffTab.vue`) gets a comment gutter and inline threads under the commented lines. Opening a card's changes opens its worktree diff there, file by file. There is one review surface for the owner and reviewer Familiars, reusing chunk navigation and the layout toggle (`diffActions.ts`). |
| K53 | **Review comments live in local per-project SQLite**, beside the task-worktree bindings. Each records the card id, file, line range, the commit or diff hash it was written against, its author (the owner or a Familiar), thread replies and a resolved flag. Local and disposable, like cards (K15). |
| K54 | **Comments go out batched, as a review.** Comments are drafts until a verdict is submitted, Approve or Request changes. Request changes sends the author one brief with every comment, its file:line and a snippet. The author replies per thread and marks comments addressed. It works the same whichever of the owner or a Familiar reviewed. |
| K55 | **Agent Review runs after Verify, and is opt-in.** The flow is In Progress → Verify → Agent Review → In Review, so only cards that passed checks are reviewed. It runs for cards dropped into the column, or for workstreams the owner has opted in. Other cards skip to In Review. It is not on by default, because it costs a second model run. |
| K56 | **A reviewer Familiar submits through one structured tool, `kleron_review_submit`.** It takes the card id, a verdict and the comments (file, line range, body). Kleron stores them as one batched review (K54) and renders them in DiffTab. This is the same pattern as `kleron_plan_propose`, so there are no half-written reviews. |
| K57 | **Threads on changed lines are kept and marked outdated.** A thread stays attached to the commit it was written on. If its lines changed, it shows as "outdated" with the original snippet and can still be resolved. If the lines are untouched, it carries forward to the new diff. Nothing is silently re-anchored. |
| K58 | **The same reviewer re-reviews, for at most 2 rounds.** It sees its open threads plus the diff since its last review. After 2 Request-changes rounds the card goes to In Review for the owner, with the open threads listed. |
| K59 | **Inline review works on any agent's worktree diff:** a card's, a plain chat's (from its Changes card, "Review changes"), or a squad job's. For a chat without a card, Request changes is sent as a follow-up turn, as in K48. The owner's own uncommitted changes are not in scope. |
| K60 | **Post-v1 order: E1 → G → E2 → H → I → J.** E1 is inline review for the owner on any agent's diff (K52–K54, K57, K59), with no squad needed. G is local-CI reach. E2 is the Agent Review column and reviewer Familiars (K28, K29, K55, K56, K58). Then H (local board migration), I (tracker intake) and J (Hub decisions inbox). |
| K61 | **The merge gate blocks, with an override.** When work is about to land (card merge, the Changes card's Apply, a squad job landing) and checks fail, landing stops and shows the digest, with "Land anyway" (logged on the card) and "Send back to agent". A squad job landing on its integration branch can't override itself; it becomes a stuck ask. The gate reuses the last Verify result when the diff hasn't changed since. Owner note: allow a hard block as an option (K65). |
| K62 | **Each check lists its stages: `on: [verify, gate, watch, push]`.** The default is verify plus gate. Kleron's suggestions mark fast checks (lint, typecheck) for watch too, so slow suites stay out of it. |
| K63 | **Watch runs at turn end and shows only on a chip.** After each agent turn that changed files in a card's worktree (debounced), Kleron runs the `watch` checks. The result shows on the card's chip. The agent hears about it only on a failure, as a short digest at its next turn, so passes cost nothing. |
| K64 | **Pre-push covers Kleron's own pushes only.** Pushes Kleron performs (the Git panel's Push, PR creation) run the `push` checks first, with the same block-with-override. Nothing is written into the repo's git hooks, so it doesn't conflict with husky or an existing `core.hooksPath`. A terminal `git push` is untouched. |

## Open threads

- The Experience Modes matrix review (K31), done separately.
- Spec written: [[spec-spec-to-ship]]. Its open questions are tracked there.
