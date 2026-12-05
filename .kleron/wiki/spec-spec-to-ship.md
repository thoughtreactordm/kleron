---
title: 'Spec: Spec-to-ship kanban'
created: '2026-11-29T04:06:07.952Z'
updated: '2026-11-29T04:06:07.952Z'
---
# Spec: Spec-to-ship kanban

> **Superseded (2026-12-05) by [[spec-kanban-v2]].** Keep this doc for historical reference only. Local CI core (F) carries forward as a workspace primitive; trigger columns (`Agent Planning`, `Verify`, `Agent Review`), `^block-id` anchors/chips, and `kleron_plan_propose` are retired in Phase 0 of [[spec-kanban-v2]].

**Status:** superseded (was first-pass draft, 2026-11-28, from a design interview with the owner; reasoning and starting point in [[explore-kanban-niche]]). Decisions are the owner's answers unless marked *Spec note*. **Supersedes Part B of [[spec-kanban-upgrades]]** (WS30-7..17, never built). Part A (WS30-1..6) shipped and is unaffected. Workstream **WS43** (Spec-to-ship Kanban), target **0.29.0**. Integration branch not cut yet. v1 cards are cut as WS43-1..12 (label `v1`). Post-v1 cards are cut once both loops work (K39).
**Source:** the interview (K1–K65), a code survey of the current kanban, squad and diff surfaces (2026-11-28), and [[explore-ade-competitors]].

## Summary

The agent kanban (card → worktree → agent → diff → merge) is a commodity now. Kleron's niche is **spec-to-ship**: an idea or ticket becomes a plan in a wiki spec, the plan becomes cards, agents work the cards, Kleron verifies the work locally, and what shipped flows back into the spec.

```
ticket / idea ─▶ Agent Planning ─▶ plan in spec (approved) ─▶ cards ─▶ work ─▶ Verify (local CI) ─▶ Review ─▶ land ─▶ spec reconciled
```

No competitor closes the loop back into a spec or runs CI locally. Two thin loops prove the idea in v1:

1. **Idea → spec → cards.** The spec spine and a minimal Agent Planning.
2. **Card → verified.** The local CI core.

Everything else is specified here and built after v1, in a fixed order (K60).

## What exists today

- **Cards** (`src/shared/kanban.ts:191`) are markdown files in `.kleron/board/`, still git-tracked. Each has priority, labels, a workstream, `dependsOn`, and the agent and effort to kick off with.
- **Columns:** seven defaults (`DEFAULT_KANBAN_COLUMNS`, `kanban.ts:285`): Backlog, Blocked, To Do, Agent To Do, In Progress, In Review, Done. The board schema is `KANBAN_BOARD_VERSION = 3`, and v3 added Agent To Do. Triage sits off the board.
- **Workstreams** (`kanban.ts:345`) have a tag, numbering, `dependsOn` and an `integrationBranch`. Specs are linked only in prose ("Spec: [[…]]").
- **Agent tools** (`src/main/kleron-tools/kanban.ts`): card CRUD, `task_status`, `task_in_review`, `task_blocked`, and `assign_to_me` with checkout locks.
- **Kickoff** (`useKickoff.ts`) gives a card its own worktree, and merging moves the card to Done (`kanban.autoDoneOnMerge`, `TaskWorktreeService`).
- **The squad** ([[spec-familiar-squad]]):
  - It routes `agent-todo` cards through Jev (`SquadRouting.ts`), in dependency order (WS37-28).
  - Job state drives cards In Progress → In Review → Done on PR merge or landing.
  - Domain files carry `triggers` (`SquadTrigger`, `src/shared/familiar/squad.ts:69`). Cid's are `agent-todo` plus a weekday morning schedule (`builtIns.ts:63`).
  - Needs-you asks are a typed union (`squad.ts:340`): route, post, delete, spend, stuck, handoff, domain, memory.
- **Diff surfaces:** `DiffTab.vue` (the CodeMirror diff, with chunk actions through `diffActions.ts`), `ChatDiffCard.vue`, and `ChatChangesCard.vue` (WS24 Apply or Discard). There is no comment model.
- **Script detection:** Preview detects package.json dev scripts (`previewSupportDetection.ts`, `PreviewConfigService.ts`).
- **Modes:** `kanban.enabled` is `lite`. The squad (`familiar.enabled`) is `advanced` and off by default.
- **Not built:** WS30 Part B (local board, ticket binding, adapters, context injection, import), an assignee field, checklists, a PR link on cards, diff comments, and any spec ↔ card link.

## Decisions

### Positioning and scope

| # | Decision |
| --- | --- |
| K1 | **Primary niche: spec-to-ship.** The wiki spec is the source of truth. It wins tie-breaks against an autonomous squad board, a cross-project cockpit, or a personal layer under work trackers, though those can still exist. |
| K2 | **Scale axes: many projects and an extensible surface.** Many cards and many concurrent agents are not primary axes. |
| K3 | **Cards are for both, split by column.** To Do is the owner's, the agent columns are the squad's, and the column says who acts. |
| K4 | WS30 Part B was reopened as input. It is superseded by this spec. |
| K35 | **v1 is two thin loops:** the spec spine (A), a minimal Agent Planning (B-lite: no too-big escalation), and the local CI core (F). |
| K36 | **Deferred past this spec's first release:** per-phase reconciliation (C) and custom trigger columns. |
| K39 | One spec covers everything, and only v1 cards are cut first. |
| K51 | v1 is locked as described in §v1. |
| K60 | **Post-v1 order:** E1 (inline review) → G (local-CI reach) → E2 (Agent Review) → H (local board) → I (tracker intake) → J (Hub inbox). |
| K31 | How the trigger columns behave with the squad off is **deferred to the Experience Modes matrix review**. Until then the squad-off path is K9's watched chat kickoff. |

### The spec spine (A)

| # | Decision |
| --- | --- |
| K5 | A workstream has a `spec` field naming one wiki doc. A card can cite a section or decision anchor in it, and opens to that paragraph. |
| K40 | **Anchors are decision ids, else Obsidian block ids.** A decision row is cited by its id (H21, K5). Any other section gets a block id (`^csv-writer`), which Kleron adds the first time a card cites it. Links look like `[[spec-x#^csv-writer]]`, and renaming a heading never breaks them. |
| K32 | **Specs show section chips in the Wiki panel** ("3 cards · 1 in review"), which list and open those cards. Sections with no cards show nothing. There is no new panel. |
| K34, K38 | **A work card's agent gets its spec section and the approved plan.** A linked ticket's full snapshot goes to planning and reconciliation only. Work cards see the ticket's key and status, and fetch the rest through the tools on request. This replaces WS30 D14. |

### Agent Planning (B)

| # | Decision |
| --- | --- |
| K6 | It takes either kind of card. A rough card is expanded into a plan. A card pointing at a spec section or phase is cut into cards for that section. |
| K7 | **The plan is approved before any card is cut.** |
| K10 | The plan always lives in the wiki: under the cited section, as a new section in the workstream's spec, or in a new `plan-<slug>` doc that becomes the workstream's spec if one is created. |
| K11 | *(post-v1)* Too big: the planner drafts a spec skeleton and asks for a design interview. No cards are cut. |
| K8, K13 | Cid runs it by default. **Planning is a trigger, not a role:** any Familiar opts in through its domain file, with a Squad settings toggle. R1 and R2 hold. |
| K14 | With several planners, Jev picks and a drag overrides. There is no per-workstream setting (R6). |
| K9 | Fallback: Cid, then any fitting Familiar through Jev, then (squad off) a watched chat kickoff with a planning prompt on the card's agent. |
| K43 | **One structured tool, `kleron_plan_propose`.** Kleron writes the section and raises a `plan` ask. |
| K41 | Approval is the plan plus a card checklist: untick cards, flip each one's lane (To Do or Agent To Do), approve, and the cards are created in one batch. Reject returns the planning card with a note. |
| K44 | With the squad off, approval is an inline chat card. With it on, it is a Needs-you `plan` ask. One component serves both. |
| K47 | An approved planning card moves to Done, linking its children and the plan section. |
| K50 | The column sits between Backlog and To Do. Any card or triage item can enter it. It is always present. |

### Local CI (F core in v1, G reach after)

| # | Decision |
| --- | --- |
| K21, K23 | **Agent Verify runs checks first, with an agent only on demand.** Kleron runs the declared checks itself. A pass goes to In Review, a fail goes back to the author with a digest. An agentic QA pass (driving Preview against acceptance notes) runs only for cards with acceptance notes or a UI label *(post-v1, with E2)*. |
| K24 | Checks live in a tracked `.kleron/checks.json`, suggested from package.json scripts and reusing Preview's script detection. |
| K25 | **A failure digest is parsed, with a delegate fallback.** Parsers follow output formats, not tools (`file:line` diagnostics, JUnit XML, SARIF, the vitest/jest JSON reporters), so one parser covers many ecosystems. They give failing names, the first error, and file:line. Output no parser reads gets a cheap-delegate summary of its error-looking lines. The model never sees raw output. |
| K27 | Runs are headless child processes (no pty). A chip on the card and in the bottom bar shows the state. Clicking it opens the run's log in a read-only Terminal tab. |
| K42 | **Verify runs automatically before review.** With a `checks.json`, finishing a card (`task_in_review`, or a squad PR) routes it through Verify. Dragging a card in also runs it. Without the file, nothing changes. |
| K45 | The Verify column appears when `checks.json` exists, between In Progress and In Review. |
| K46 | Cards without a worktree verify in their own checkout. Runs on the shared main checkout are labelled "includes uncommitted changes outside this card". |
| K48 | A failed chat-run card gets the digest as a follow-up turn and moves back to In Progress. |
| K49 | Verify stops after 3 failures in a row and the card is stuck (U17): hint-and-retry, take over, or move to To Do. |
| K26 | *(G)* Local CI reaches past the column to the merge gate, run checks anywhere, pre-push, and Hub status. `kleron_run_checks` ships in v1. (Watch was dropped, K70.) |
| K61 | *(G)* **The merge gate blocks, with an override.** Card merges, the Changes card's Apply and squad landings stop on red, with "Land anyway" (logged) and "Send back to agent". A squad landing can't override itself; it becomes a stuck ask. The last Verify result is reused when the diff hasn't changed. |
| K65 | *(G)* A check can be `blocking: "hard"` in `checks.json` (default `"override"`). A hard failure offers no Land anyway. |
| K62 | Each check lists its stages: `on: [verify, gate, push]`, default `[verify, gate]`. |
| K63 | ~~*(G)* Watch runs at turn end and shows only on a chip.~~ Dropped 2026-12-04 (K70). |
| K64 | *(G)* Pre-push covers Kleron's own pushes only (Git panel Push, PR creation). Nothing is written into the repo's git hooks. |

### Review (E1 inline review, E2 Agent Review)

| # | Decision |
| --- | --- |
| K52 | *(E1)* **Reviews happen in the editor's DiffTab**, which gets a comment gutter and inline threads. A card's changes open its worktree diff there. |
| K53 | *(E1)* Comments live in local per-project SQLite: card or worktree, file, line range, the commit or diff hash written against, author, replies, and resolved. |
| K54 | *(E1)* **Comments go out batched, as a review.** They are drafts until a verdict (Approve or Request changes). Request changes sends one brief with every comment. The author replies per thread and marks comments addressed. |
| K57 | *(E1)* Threads on changed lines stay attached to their commit and are marked outdated. Threads on untouched lines carry forward. Nothing is silently re-anchored. |
| K59 | *(E1)* **Inline review works on any agent's worktree diff:** a card's, a chat's (Changes card → "Review changes"), or a squad job's. For a chat without a card, Request changes is a follow-up turn. The owner's own uncommitted changes are not in scope. |
| K28, K55 | *(E2)* Agent Review is a trigger column after Verify (In Progress → Verify → Agent Review → In Review), and **opt-in**: cards dropped in, or workstreams the owner opted in. Approve moves the card on, and Request changes returns it to the author. |
| K29 | *(E2)* Reviews come from a Familiar other than the author, preferring a different agent brand. |
| K56 | *(E2)* One structured tool, `kleron_review_submit`, takes the card id, a verdict and the comments. |
| K58 | *(E2)* The same reviewer re-reviews, for at most 2 rounds, then the card goes to In Review with the open threads listed. |

### Trigger columns (D)

| # | Decision |
| --- | --- |
| K18 | Agent To Do and Agent Planning generalise into a **column with a trigger** that Familiars subscribe to. |
| K21 | Preset trigger columns: Agent Planning, Agent To Do, Agent Review, Agent Verify. |
| K22 | *(deferred, K36)* Custom columns are a column plus a trigger name. Familiars opt in through their domain file. There is no per-column brand or permission config. |

### Trackers and the board (H, I, J)

| # | Decision |
| --- | --- |
| K15 | *(H)* Cards stay local and gitignored, as WS30 D1–D4 say: opt-in migration banner, no snapshots. The spec is the record that lasts. |
| K16 | *(I)* **A linked ticket is planning intake.** It creates or binds a workstream and drops a planning card. The status badge, TTL refresh and archive prompt from D7 and D13 stand. |
| K19 | *(I)* **No outward tracker updates**, not even through a vendor MCP. The owner updates the ticket, and can copy the reconciliation summary. This tightens D8. |
| K20 | *(I)* **Ticket drift is flagged, with a re-plan offer.** A ticket that changed after its plan was approved gets a "ticket changed" badge and an inbox item showing what changed, with Re-plan, Keep plan and Archive. |
| K30 | *(I)* Ticket sub-tasks and checklist items feed the planner. They are not imported as triage (this replaces D15). |
| K33 | *(I)* WS30 D9–D13 are kept (native adapters in main, GitHub Issues, Linear, Jira Cloud and link-only for v1, global credentials in SecretsService, paste or picker linking, focus refresh with a ~5 min TTL), as the first implementations of the stable adapter interface (K18). |
| K17 | *(J)* The Hub shows a kanban **decisions inbox** across spaces (plans to approve, interview escalations, reconciliation diffs, stuck and blocked cards), reusing Needs you. Boards stay per space. |
| K12, K37 | *(C, deferred)* When every card with a phase label (`p1`) is Done, the Familiar with `phase-done` proposes "as built" spec edits as one diff. A workstream lists its phase labels in order. |

### Post-v1 design pass (2026-12-04)

Settles the "To settle before cards" lists under §After v1.

| # | Decision |
| --- | --- |
| K66 | *(E1)* **Comments start from a gutter +.** It appears on hover. Click for one line, shift-click or drag for a range. The thread renders as a CodeMirror block widget under the range's last line. |
| K67 | *(E1)* **"Review changes" opens one Review tab**: a DiffTab in review mode with a file-list rail over the worktree's changed files. Drafts collect across files, and one verdict bar (Approve / Request changes) sits at the top. Cards and squad jobs open the same tab. |
| K68 | *(E1)* **Request changes sends one markdown brief**, grouped by file: `path:line`, a short quoted snippet, the comment and a thread id. The author answers through one tool, `kleron_review_reply` (thread id, reply text, `addressed`). |
| K69 | *(G)* **The gate shows reuse inline.** Next to the merge / Apply button: "Checks passed · 12 min ago · same diff", with a Rerun link. Green lands with no extra click, and red shows the gate (K61). Runs must record the diff hash they ran against, which the v1 run store doesn't do yet. |
| K70 | *(G)* **Watch is dropped.** Checks run only at Verify, the gate, push and on explicit runs. G removes the `watch` stage from `CHECK_STAGES` and from the suggested defaults. Why: mid-card code is often broken on purpose (a half-done refactor), so most failures would be noise. A digest injected into the agent's next turn pulls it off its own plan. Several agents each typechecking every turn would load the machine. And agents already run lint and typecheck before finishing, with Verify behind them. |
| K71 | *(G)* **A Hub card shows one check chip**: the space's latest run (green, red or running, plus time ago). Its peek lists the last run per card. Failures go to the inbox (J). |
| K72 | *(E2)* **The reviewer sees** the worktree diff, the card body, the linked spec section (specRef) and the last Verify digest. It runs read-only in the card's worktree so it can open files for context. It never sees the author's chat. |
| K73 | *(E2)* **The reviewer prompt targets spec match and correctness bugs.** No style nits (lint covers those). At most ~10 comments, each with a severity. |
| K74 | *(E2)* **Brand preference is soft.** Prefer a Familiar on a different brand, and fall back to any other Familiar. If the author is the only Familiar, it reviews in a fresh session and the card notes "same reviewer". Pick through Jev with the brand as a hint, not a filter. |
| K75 | *(I)* **The ticket key is a workstream field, not its tag.** The workstream keeps a normal tag (auto or typed). The key (`PROJ-123`) is stored on the workstream and shown as a badge on cards, the workstream and the inbox. Card ids and branch names are unchanged, which closes WS30 §10's parsing risk. |
| K76 | *(I)* **The drift item is a field diff**: changed fields (title, status category, sub-tasks added and removed) plus a text diff of the description against the snapshot taken at plan approval. Actions: Re-plan, Keep plan, Archive. |
| K77 | *(I)* **The adapter interface is pull-only, in main:** `parseLink(url) → ref`, `fetch(ref) → NormalizedTicket { key, title, body, statusCategory, subtasks[], updatedAt, url }`, `search(query)` for the picker, and auth from SecretsService. Link-only implements just `parseLink`. Drift compares `NormalizedTicket` snapshots. |
| K78 | *(J)* **The inbox sorts by urgency**: one flat list in Needs you, ordered by kind (stuck > blocked > plan > drift) and then oldest first. Each row carries its space chip. |
| K79 | **Verify history (open Q2):** the chip popover lists a card's last 5 runs (result, time, same-diff flag), and each opens its log. The store keeps 20 per card and prunes when the card is Done. |

**Spec note (trigger names):** a trigger's name is its column's id, following `agent-todo`: `agent-planning`, `agent-todo`, `agent-review`, and `agent-verify` for the optional agentic QA pass. Verify's checks need no trigger, because Kleron runs them. `phase-done` (C) is an event trigger, not a column.

## v1

### A. Spec spine

**Data**
- `KanbanWorkstream.spec?: string` is a wiki doc name, stored in `workstreams.json`.
- `KanbanCard.specRef?: string` is an anchor link such as `spec-hub#H21` or `spec-reports-export#^csv-writer`, stored in card frontmatter.
- `KanbanCard.plannedFrom?: string` (taskId of the planning card) and `KanbanCard.planned?: string[]` (on a planning card: the cards it produced).

**Anchors** (K40)
- A decision id resolves to its table row.
- A block id resolves to the block that carries `^id`.
- When a card cites a section with no id, Kleron writes `^<slug>` at the end of that section's heading line. That is a wiki write, through `WikiService`. The slug comes from the heading text, with a numeric suffix on collision.

**Wiki chips** (K32)
- The Wiki panel asks the kanban store for cards whose `specRef` points into the open doc, groups them by anchor, and renders a `UBadge` chip beside each anchored heading or row.
- Clicking a chip opens a `UPopover` that lists the cards and opens them in the kanban slideout.
- Stale anchors (cited but missing from the doc) appear in a "Missing anchors" footer, so they are never silently dropped.

**Agent context** (K34)
- Kickoff and `kleron_task_status` add the card's spec section (resolved from `specRef`), the plan section if `plannedFrom` is set, and a one-line ticket marker when the workstream is bound (I).

**Editing**
- The card editor and the workstream form get a spec picker (wiki doc search, then an anchor list), built from Nuxt UI `UInputMenu`.
- The MCP card and workstream tools accept and return `specRef` and `spec`.

### B-lite. Agent Planning

**Column**
- `agent-planning` ("Agent Planning") is inserted between Backlog and To Do.
- `KANBAN_BOARD_VERSION` 4 migrates existing boards once, the same way v3 added Agent To Do.

**Trigger**
- `agent-planning` is added to `SQUAD_EVENT_TRIGGERS`.
- Cid's built-in gains it.
- A Squad settings toggle per Familiar adds or removes it in the domain file.
- Routing reuses `SquadRouting`: Jev among the Familiars holding the trigger, a lone holder claims, and a drag overrides.

**Squad off** (K9)
- Moving a card into Agent Planning opens a chat kickoff on the card's agent with the planning prompt.

**Planning prompt**
- Read the card, its `specRef` section or the workstream spec, and related cards.
- Write one plan section.
- Propose cards with anchors.
- Call `kleron_plan_propose` once. Don't create cards directly.

**`kleron_plan_propose`** (K43), input:

```ts
{
  taskId: string            // the planning card
  spec: string              // target doc; created as plan-<slug> if absent (K10)
  anchor?: string           // existing section to plan under; else a new section
  title: string             // section heading
  markdown: string          // the plan body
  cards: Array<{ title: string; body: string; anchor?: string; lane: 'todo' | 'agent-todo'; dependsOn?: number[] }>
}
```

- Kleron writes the section, then assigns block ids to the new anchors.
- It records a pending plan in per-project SQLite, beside the task-worktree bindings.
- It raises the approval: a `plan` ask (`{ kind: 'plan'; taskId; spec; anchor; cards }`) in the squad, or an inline chat card in a chat.
- The tool returns immediately. Approval is asynchronous.

**Approval component** (K41, K44)
- One Vue component, used by both the Needs-you ask and the chat card.
- It shows a link to the plan section and a checklist of cards (`UCheckbox`, title, anchor, and a lane `USelect`).
- Approve creates the ticked cards in one batch, with `plannedFrom`, `specRef`, `workstream` and `dependsOn` mapped. It then moves the planning card to Done with `planned` filled in.
- Reject asks for a note (`UTextarea`), moves the planning card back to Backlog, and appends the note to the card. The plan section stays in the spec, marked *rejected*, so the reasoning isn't lost.

### F. Local CI core

**`.kleron/checks.json`** (tracked):

```json
{
  "version": 1,
  "checks": [
    { "name": "typecheck", "command": "npm run typecheck", "cwd": ".", "timeoutSec": 300, "parser": "lines", "on": ["verify", "gate"], "blocking": "hard" },
    { "name": "lint", "command": "npm run lint", "parser": "lines", "on": ["verify", "gate"] },
    { "name": "test", "command": "npm test -- --reporter=json", "parser": "vitest", "on": ["verify", "gate"] },
    { "name": "pytest", "command": "pytest --junitxml=.reports/pytest.xml", "parser": "junit", "report": ".reports/pytest.xml" }
  ]
}
```

- Defaults: `cwd` "." (the worktree root), `timeoutSec` 600, `parser` "exit", `on` `["verify", "gate"]`, `blocking` "override".
- `report` (for `junit`, `sarif`, `vitest`, `jest`): a file or a directory of report files the tool writes, relative to `cwd`. `{reportDir}` in `command` or `report` becomes a fresh temp folder for each run, removed afterwards, so reports don't land in the project. Only files written during the run count, so Gradle's and Maven's leftovers from an earlier run are ignored. Without it, the report is read from stdout, then stderr.
- `match` (for `lines`): the check's own regex, with named groups `message` (required) and `file`, `line`, `column`, `code`, `severity`. It replaces the built-in line formats.
- The parser names `tsc` and `eslint` from earlier builds are read as `lines`.
- In v1 only `verify` and the explicit runs (`kleron_run_checks`, the palette) are honoured. `gate` and `push` light up in G. (`watch` shipped as a stage in v1 code and is removed in G, K70.)

**Suggestion**
- When `checks.json` is absent and the project root shows typecheck, lint or test tooling, a one-time banner on the board offers "Set up checks". It shows a preview of the file, and on accept writes it and adds the Verify column (K45).
- What it reads, and what it writes (names are per tool, so a repo with several ecosystems gets them all):
  - package.json `typecheck`/`tsc`, `lint` and `test` scripts, run with the lockfile's package manager (npm, pnpm, yarn, bun). Typecheck and lint get `lines`; vitest and jest get their JSON reporters.
  - Python (pyproject.toml, setup.cfg, requirements*.txt, pytest.ini, conftest.py): ruff, mypy and pytest when configured or listed as dependencies, run through `uv run`, `poetry run` or `pdm run` when locked, else the Python on PATH. pytest writes JUnit XML to `{reportDir}`.
  - Cargo.toml: `cargo check --all-targets` (or `cargo clippy --all-targets` when the project configures clippy) and `cargo test`.
  - go.mod: `go vet ./...`, `golangci-lint run` when configured, and `go test ./...`.
- Only the root is read; nested projects in a monorepo get their checks by hand (with `cwd`).

**Runner** (main, `src/main/services/checks/`)
- Plain `child_process` spawns through the shared platform layer (WS22's `resolveExecutable` and login-shell PATH).
- One run per worktree at a time. A new request cancels a running one.
- Checks in a run go in file order and stop at the first `hard` failure.
- Output is kept per run in memory, with a capped tail persisted beside the run record in per-project SQLite.

**Parsers** (K25). They follow formats, not tools, and keep errors only (warnings and notes don't fail a check).
- `lines`: `file:line[:col]` diagnostics. Built in: tsc (plain and `--pretty`), eslint/stylelint stylish, gcc/clang, rustc/cargo (`error[E…]` with its `-->` line) and cargo test panics, go build/vet and go test (with the failing test's name), mypy, ruff/flake8, and pytest's location lines. Or the check's `match` regex.
- `junit`: JUnit XML, giving failed test names, file:line and the first assertion message (pytest, vitest, mypy, cargo-nextest, gotestsum, Gradle, Maven).
- `sarif`: SARIF results at level `error` (gcc, ruff, semgrep, CodeQL, clippy-sarif).
- `vitest` / `jest`: their JSON reporters (jest emits JUnit only through an extra package).
- `exit`: nothing to parse.
- When a failed check has no parser or parsing finds no errors, a cheap delegate summarises an excerpt (`taskClass: read-digest`, tool-less): the lines that look like errors from anywhere in the output, with a little context, plus the last lines. If nothing looks like an error, the excerpt is the last 20 lines. With no delegate set up, the digest keeps a few of those lines.
- The digest is capped at about 40 lines.

**Verify flow** (K42, K45–K49)
- `task_in_review` on a project with checks moves the card to Verify, not In Review, and starts a run. A squad PR does the same.
- Pass: the card moves to In Review and the chip turns green.
- Fail: the card goes back to In Progress. The squad job gets the digest. A chat gets it as a follow-up turn.
- 3 failures in a row: a `stuck` ask (squad) or the same choices as a chat card.
- A cardless run on the main checkout carries the K46 label.

**`kleron_run_checks`**
- `{ checks?: string[], stage?: 'verify' }` runs in the caller's worktree and returns the digest only.
- Agent CLIs drop a tool call after about 60s, so a run still going after 45s returns its `runId` with status `running`. The agent calls again with `{ runId }` to keep waiting.

**UI**
- A run chip (`UBadge`, with running, pass and fail states) on the card and in the bottom bar.
- Clicking the chip opens the read-only log tab (K27).
- A "Run checks" palette command.

### v1 cards (cut 2026-11-28 as WS43-1..12, label `v1`)

| Card | Piece | Depends on |
| --- | --- | --- |
| WS43-1 | Spec spine data: workstream `spec`, card `specRef`/`plannedFrom`/`planned`, MCP fields | — |
| WS43-2 | Anchor resolution and the Obsidian block-id writer in `WikiService` | WS43-1 |
| WS43-3 | `.kleron/checks.json`: schema, loader, suggestion banner, Verify column | WS43-1 |
| WS43-4 | Wiki section chips, popover, missing-anchors footer | WS43-2 |
| WS43-5 | Spec pickers, and spec-section context injection | WS43-2 |
| WS43-6 | Agent Planning column (board v4) and the `agent-planning` trigger | WS43-1 |
| WS43-7 | Headless check runner, parsers and digest | WS43-3 |
| WS43-8 | `kleron_plan_propose`, pending-plan store, `plan` ask kind | WS43-6, WS43-2 |
| WS43-9 | Verify flow: route, bounce, stuck after 3 | WS43-7, WS43-3 |
| WS43-10 | Plan approval component: Needs-you ask and inline chat card | WS43-8 |
| WS43-11 | `kleron_run_checks`, run chip, log tab, palette command | WS43-9 |
| WS43-12 | Planning prompt and squad-off planning kickoff, verified end to end | WS43-10 |

WS43-1, 3, 6 and 8 touch shared types, the board schema or the ask union, so they are serialised per AGENTS.md. Loop 1 runs 1 → 2 → (4 ∥ 5), and 1 → 6 → 8 → 10 → 12. Loop 2 runs 1 → 3 → 7 → 9 → 11.

## After v1 (specified, cards cut later)

### E1. Inline review
DiffTab comment gutter and threads (K52), the SQLite store (K53), batched reviews (K54), outdated threads (K57), and every agent worktree diff (K59).
**Settled (2026-12-04):** gutter + and block-widget threads (K66), the Review tab with a file rail (K67), and the markdown brief plus `kleron_review_reply` (K68).

### G. Local CI reach
The merge gate (K61, K65) at `TaskWorktreeService` merge, the Changes card's Apply and the squad landing. Pre-push on Kleron's pushes (K64). Hub status: each space's latest run on its Hub card, failures in J.
**Settled (2026-12-04):** inline reuse status, with the diff hash recorded on runs (K69). Watch dropped and its stage removed (K70). One check chip per Hub card (K71). Verify history of 5 shown and 20 kept (K79).

### E2. Agent Review
The `agent-review` trigger column (K55), routing to another Familiar and brand (K29), `kleron_review_submit` (K56), the 2-round cap (K58), and the agentic QA pass on `agent-verify` (K23).
**Settled (2026-12-04):** reviewer context (K72), prompt focus and cap (K73), soft brand preference through Jev (K74).

### H. Local board
WS30 D1–D4 as written (K15): gitignore for new projects, an opt-in migration banner with a staged `git rm --cached`, and no snapshots.
**In the card:** update the stale "PM files are tracked" comments and docs. No design question left.

### I. Tracker intake
The adapter interface plus GitHub Issues, Linear, Jira Cloud and link-only (K33). Linking creates or binds a workstream and a planning card (K16). Sub-tasks feed the planner (K30). Drift detection (K20). No write-back (K19).
**Settled (2026-12-04):** the adapter interface (K77), the ticket key as a workstream field rather than the tag (K75), and the drift field diff (K76).

### J. Hub decisions inbox
Kanban asks from every live space in Needs you (K17): `plan`, `stuck` and blocked cards, and later reconciliation diffs and interview escalations.
**Settled (2026-12-04):** a flat list sorted by urgency, each row with a space chip (K78).

### Deferred (K36)
- C, per-phase reconciliation (K12, K37).
- K11, too-big escalation.
- K22, custom trigger columns.

## Conflicts with existing docs

- [[spec-kanban-upgrades]] Part B is superseded. D1–D4, D7 and D9–D13 carry over. D8 is tightened by K19. D14 is replaced by K34, and D15 by K30. Its WS30-7..17 cards are re-cut from I and H.
- [[spec-familiar-squad]] gains new triggers (`agent-planning`, `agent-review`, `agent-verify`, `phase-done`) and a new `plan` ask kind. Its R1, R2 and R6 hold (K13, K14).
- The memory note that `.kleron` PM files are git-tracked stays true until H lands.

## Non-goals

- Writing to external trackers in any form (K19).
- Team sync, shared boards, or showing teammates' cards.
- Remote or cloud executors. Local CI runs on this machine.
- Writing into the repo's git hooks (K64).
- A role or "PM" object for Familiars (K13).
- Custom column automations or per-column brand and permission config (K22).
- Tiering per Experience Mode, which waits for the modes matrix review (K31).

## Open questions

1. ~~Workstream and release~~: settled 2026-11-28 as a new workstream, WS43, targeting 0.29.0.
2. ~~Verify run history~~: settled 2026-12-04, K79.
3. Wiki chips in the TipTap editor (WS36 P2): do they render in WYSIWYG mode, or only in the reading view?
   - Partly answered by WS43-4 (2026-12-03): the Wiki's edit mode is still the CodeMirror source editor, not TipTap. Chips render there as widgets at the end of each anchored line and follow edits live. The Missing anchors footer shows in both views. TipTap is used only in the Prose panel, which shows no chips. The WYSIWYG question stays open until WS36 P2 puts TipTap in the Wiki. The chip is a standalone component (`WikiSectionChip`), so a TipTap node view can mount it.
4. ~~Plan size guard~~: shipped in WS43-8. `PLAN_CARDS_MAX = 12` (`src/shared/plans.ts`), and `composePlan` refuses a bigger plan and asks for phases.
