---
title: 'Spec: Kanban v2 — Local-First Engineering Workbench'
created: '2026-12-05T01:05:00.000Z'
updated: '2026-12-29T02:26:24.945Z'
---
# Spec: Kanban v2 — Local-First Engineering Workbench

**Status:** locked, 2026-12-05 — course correction after reviewing WS43 v1. **Supersedes [[spec-spec-to-ship]]** (and WS30 Part B). Target: **0.29.x** (Phase 0 Strip & Reset lands on `0-29-0/integration` before new v2 phases cut).

**Local coordination pilot.** [[charter-kleron-cloud]] §§2, 6 and 8 propose decisions, revision receipts, local claims and observed activity across worktrees on one machine. Keep manual use available without an agent, account or Sync. The pilot leaves board and wiki Markdown authoritative and isolates coordination records in `project.db`. A project storage migration requires separate review. No network service enters the core workflow.

## 1. Premise

Kleron's PM and Knowledge layer is built for two overlapping people:

1. **The day-job IC** who interfaces with Jira (or Linear / GitHub Issues) every workday, breaks Stories into waves of sub-tasks and PRs across repos, cares about clean business cases and acceptance criteria, and has to log time in Tempo.
2. **The stubborn developer** who isn't sold on handing the wheel to an autonomous agent pipeline — they want a calm, fast, manual-first local workbench, with the freedom to dial up agent help one card at a time under tight human control.

"Solo-first" (Golden Rule 3) does **not** mean hobbyist — it means Kleron stays local-first with zero team/cloud multiplayer infrastructure in core, while acting as a **Swiss army knife over the PM tools and models you already use**.

WS43 v1 drifted toward an **autonomous agent factory** (9→10 columns, trigger lanes for planning/verify/review, premature wiki writes with `^block-id` surgery and rejected-plan tombstones). Kanban v2 resets the board to a calm, human-legible workbench and puts the engineering investment where daily leverage is highest:

```
External Story / Idea ─▶ Local Workstream (gitignored) ─▶ Clean 5-column board ─▶ Manual or Agent work
                                                                                        │
                                     Tempo worklog / Jira summary ◀─ Diff Review + Local CI Gate ◀─┘
                                     (and optional Wiki spec sync)
```

---

## 2. Locked Decisions

### Board & UX Philosophy

| # | Decision | Rationale |
|---|---|---|
| V1 | **Five default columns: `Backlog`, `To Do`, `In Progress`, `In Review`, `Done`.** | Fits inside a Dockview panel without horizontal scrolling; immediately legible to a stubborn dev on Day 1. |
| V2 | **Actions are never columns.** No `Agent Planning`, `Verify`, `Agent Review`, or custom trigger columns. | Conflating transient RPCs/triggers with workflow status bloated the board to 9–10 lanes. Actions live as buttons/menus on cards and workstreams; live run state lives on badges/chips. |
| V3 | **`Agent To Do` appears only when Familiar Squad (`familiar.enabled`) is on** (or if cards already sit in it). | Non-Squad users should never see an empty "Agent To Do" column pushing an AI-first workflow they haven't opted into. |
| V4 | **`Blocked` is a card flag (`blocked` + optional `blockedReason`), not a column.** | Moving a card to a separate Blocked column erases whether it was unstarted (`To Do`) or half-built (`In Progress`). `kleron_task_blocked` sets the flag in place. |
| V5 | **Manual-first, agent-optional at every step.** Every v2 capability (tracker pull, sub-task breakdown, checks, diff review, time logs) must be genuinely useful with zero AI enabled. | Wins over stubborn developers through control and craft rather than forcing autonomy. |

### Storage & Workstreams

| # | Decision | Rationale |
|---|---|---|
| V6 | **Local (gitignored via `.git/info/exclude`) board by default for new projects; `.gitignore` option for personal repos; opt-in migration for existing repos.** | Day-job ICs cannot commit `.kleron/board/*.md` or `workstreams.json` — or even dirty `.gitignore` — in company repos. `.kleron/checks.json` and `.kleron/wiki/` remain user-choice (tracked or local). |
| V7 | **One external Story/Issue maps to one local Workstream.** | Real Stories decompose into 4–10 local sub-tasks and waves of PRs across repos that you don't want cluttering company Jira. |
| V8 | **Workstream keeps its own tag; external `ticketKey` (`PROJ-123`) is a dedicated field.** | Preserves stable card IDs and branch conventions while surfacing the real Jira/Linear/GitHub key as a badge and auto-prefixing branch/PR names. |
| V9 | **Workstream ↔ Wiki spec is a simple 1:1 doc link (`Workstream.spec`).** No `^block-id` auto-writing, no `WikiSectionChip`, no `specRef` anchor ceremony. | Keeps markdown files clean and unmutated; avoids maintaining a bespoke Obsidian block-ID parser/writer. |
| V10 | **Cards carry optional `repo`, `branch`, and `prUrl` metadata.** | Supports day-job waves of PRs across multi-folder workspaces ([[spec-workspaces]]) while keeping the single PM root model intact. |

### Local CI & Diff Review (Workspace Primitives)

| # | Decision | Rationale |
|---|---|---|
| V11 | **Local CI (`CheckRunner`, `.kleron/checks.json`, parsers, digest, merge gate) is a workspace primitive, not a Kanban column.** | Useful for every chat, worktree, and manual branch. `VerifyFlow` runs in-place when a card enters `In Review`, showing live status on `CheckRunChip` and bouncing back to `In Progress` on fail. |
| V12 | **Drop `watch` stage from `checks.json`.** Checks run on `verify`, `gate`, `push`, and explicit runs (`kleron_run_checks` / palette). | Mid-task code is intentionally broken; turn-end checks create noise and CPU load. |
| V13 | **Inline Diff Review lives in the editor's `DiffTab` and works on any worktree or branch diff.** | Highest daily UX leverage; works identically for standalone chats, Changes cards, Squad jobs, and Kanban cards. |
| V14 | **No autonomous multi-round `Agent Review` column.** | If an AI second opinion is wanted later, it is a single *"Ask agent to review"* button inside `DiffTab` Review mode that posts draft comments alongside the owner's. |

### Trackers, Refinement & Time Tracking

| # | Decision | Rationale |
|---|---|---|
| V15 | **External trackers are pull-only.** Native adapters in main: Jira (Cloud + Server/Data Center PAT), GitHub Issues (`gh` CLI or token), Linear, and Link-only. | Avoids risky automated Jira writes; branch/PR naming gives two-way linking via Jira/Linear's own Git integrations for free. |
| V16 | **Refinement & breakdown happens interactively in chat, not via an async drop-column.** | Sharpening business cases, acceptance criteria, labels, and wave-ordered cards is conversational. Cards are created only when the user confirms; wiki docs are never mutated pre-approval. |
| V17 | **Ticket drift is a quiet badge + field diff, not an Inbox workflow.** | Refreshing a bound Story highlights changed fields/AC without inventing a new inbox triage state machine. |
| V18 | **Passive local work logs in per-project SQLite, with an isolated opt-in Tempo bridge.** | Kleron already knows which card/ticket is active. Local `work_logs` give zero-nag daily/weekly rollups by `ticketKey` (copy/CSV); optional Tempo API submission is human-reviewed and isolated (SecretsService / Panel Widget). |
| V19 | **Spec reconciliation is an explicit human-triggered diff.** | For Workstreams with a `spec`, one action reads shipped cards/PRs and opens proposed spec updates in `DiffTab`. Closes the spec-to-ship loop cleanly. |

---

## 3. Phase 0 — Strip & Reset (Prerequisite Cleanup)

Lands first as a clean PR on `0-29-0/integration` so v2 builds on a lean, accurate foundation.

### Explicitly Preserved (Do Not Revert)
- **Searchable dropdowns QoL** (`4deab35c` / `33d240f6`) — keep in full.
- **Hardening work** (`WS47-5` SquadHost decomposition, `WS48-4` async Kanban/Wiki I/O, `chore/test-project`) — keep in full.
- **Local CI core** (`src/main/services/checks/*`, `src/shared/checks.ts`, `src/main/kleron-tools/checks.ts`, `src/renderer/src/stores/checks.ts`, `CheckRunChip.vue`, `KanbanChecksBanner.vue`, log tab, `Run checks` command).
- **`Workstream.spec` + `SpecDocInput.vue`** — 1:1 Workstream ↔ Wiki doc link.
- **`useDetachedMounts.ts`** — check if `DiffTab.vue` still consumes it; keep if shared, delete if only `WikiReadView` used it.

### Surgically Stripped

| Area | Files / Symbols to Remove or Clean | Notes |
|---|---|---|
| **Block-ID anchors & Wiki chips** (WS43-2, WS43-4, WS43-5) | Delete `src/shared/wikiAnchors.ts`, `src/shared/__tests__/wikiAnchors.test.ts`, `src/shared/specContext.ts`, `src/main/services/specContext.ts`, `src/main/services/specContext.test.ts`, `src/renderer/src/codemirror/specChips.ts`, `src/renderer/src/components/panels/wiki/WikiSectionChip.vue`, `WikiMissingAnchors.vue`, `src/renderer/src/components/panels/kanban/SpecRefPicker.vue`, `src/renderer/src/composables/useSpecChips.ts`, `useSpecSection.ts`, `useSpecChips.dom.test.ts`, `src/renderer/src/utils/markdownBlockId.ts`, `markdownBlockId.spec.ts`. Clean `WikiService`, `WikiReadView`, `WikiEditView`, `DocToc`, `MarkdownEditor`, `KanbanCardView`, `KanbanCardEditor`, `useKickoff`, `kanbanHandlers`, `wikiHandlers`, `kanban.ts` tool, `ipc/contract.ts`. | Keep `Workstream.spec` and `SpecDocInput.vue`. Remove `specRef`, `plannedFrom`, `planned` from `KanbanCard` (unknown keys still round-trip via `card.extra` harmlessly on old files). |
| **`Agent Planning` column & trigger** (WS43-6, WS43-12) | Delete `src/renderer/src/composables/usePlanningKickoff.ts`. Remove `AGENT_PLANNING_STATUS` from `src/shared/kanban.ts`, `KanbanService.ts`, `builtIns.ts`, `SquadRouting.ts`, `SquadRoster.ts`, `familiarFile.ts`, `jobBrief.ts`, `SquadFamiliarPage.vue`, `kanbanMeta.ts`, `useAppBootstrap.ts`, `appEvents.ts`. | Keep historical SQLite migration `012_squad_route_column.sql` untouched so existing DBs don't break; simply stop writing `agent-planning`. |
| **Async `kleron_plan_propose` & `PlanApproval`** (WS43-8, WS43-10) | Delete `src/shared/plans.ts`, `src/main/kleron-tools/plan.ts`, `src/main/kleron-tools/__tests__/planPropose.test.ts`, `src/main/services/plans/` (`composePlan.ts`, `decidePlan.ts`, `planStore.ts`, tests), `src/renderer/src/components/kanban/PlanApproval.vue`, `ChatPlanCard.vue` (if unused), `chat.planCardLive.test.ts`. Remove `plan` ask kind from `src/shared/familiar/squad.ts`, `HubSquadAsk.vue`, `SquadHost.ts`, `squadThreads.ts`, `streamEvents.ts`, `MessageParts.vue`, `streamIngest.ts`. | Keep historical SQLite migration `023_pending_plans.sql` as an unused table (or drop cleanly in a future migration) to preserve migration numbering. Chat's own Plan Mode (`kleron_propose_plan` in `planPrompt.ts`) is unaffected. |
| **`Verify` column & `watch` stage** (WS43-3, WS43-9) | Remove `VERIFY_STATUS` column insertion from `KanbanService.ts` and `.kleron/board.json`. Remove `'watch'` from `CHECK_STAGES` and `FAST_STAGES` in `src/shared/checks.ts` and `.kleron/checks.json`. Update `verifyFlow.ts` + `kanban.ts` tool so `kleron_task_in_review` (and drag to `In Review`) triggers checks in-place: card stays in `In Review` with spinning `CheckRunChip` → stays green on pass, bounces back to `In Progress` with digest on fail (stuck after 3). | Preserves 100% of Local CI value with zero extra column. |
| **Board columns & `Blocked` flag** | Reset `DEFAULT_KANBAN_COLUMNS` (`KANBAN_BOARD_VERSION = 5`) to: `backlog`, `todo`, `in-progress`, `in-review`, `done` (plus `agent-todo` conditionally visible when `familiar.enabled` is true or non-empty). Add `blocked?: boolean` and `blockedReason?: string` to `KanbanCard`; migrate any existing cards in column `blocked` into `in-progress` (or `todo` if unbound) with `blocked: true`. Update `kleron_task_blocked` to set `blocked: true` + `blockedReason` without moving the card. | Restores a 5-column board that fits cleanly in one panel. |
| **Card chrome & dead `card.extra` bug** | Fix `KanbanCard.vue` (`meta` computed currently reads `effort`/`agent`/`dependsOn` from `card.extra`, which is dead since they are top-level fields). Add a crisp Blocked badge (with hover reason) and simplify stacked badge rows so cards stay scannable. | Eliminates silent UI drift and visual clutter. |

---

## 4. Phase 1 — Local-First Board & Multi-Repo Card Tracking

Makes Kleron immediately safe and ergonomic inside an employer's git repo and across multi-repo workspaces.

### 4.1 Local / Gitignored Board (H)
- **New projects:** Initializing a board appends `.kleron/board/` and `.kleron/workstreams.json` to `.git/info/exclude` by default (zero diff in company repos), with a one-click option to write to `.gitignore` instead for personal repos.
- **Existing tracked repos:** One-time opt-in banner ("Keep this board local?") running `git rm --cached` on `.kleron/board/` and `.kleron/workstreams.json` and adding the exclude rule (default `.git/info/exclude`). Never runs automatically.
- **What stays tracked (optional):** `.kleron/checks.json` and `.kleron/wiki/` stay independent — solo/personal repos can track them; day-job repos can exclude `.kleron/` wholesale in `.git/info/exclude`.

### 4.2 Card & Wave Metadata (`src/shared/kanban.ts`)
Add lightweight, optional fields to `KanbanCard`:

```ts
export interface KanbanCard {
  // ...existing core fields (taskId, title, status, priority, labels, workstream, workstreamId, dependsOn, agent, effort, body, extra)
  /** Card is blocked in its current column (V4). */
  blocked?: boolean
  /** Short explanation of what is blocking this card. */
  blockedReason?: string
  /** Optional wave / phase tag within a workstream (e.g. "Wave 1", "Backend"). */
  wave?: string
  /** Workspace folder name/id this card targets in a multi-repo workspace (V10). */
  repo?: string
  /** Git branch associated with this card (auto-captured on kickoff/worktree or set manually). */
  branch?: string
  /** Pull request URL associated with this card (auto-captured on PR creation or pasted). */
  prUrl?: string
  /** Optional external sub-task key (e.g. "PROJ-124") if mapped to a child Jira sub-task. */
  ticketKey?: string
}
```

- **Branch & PR naming helpers:** When creating a worktree, branch, or PR from a card whose Workstream has a `ticketKey` (or card has its own `ticketKey`), Kleron pre-fills:
  - Branch: `<type>/<KEY>-<slug>` (e.g., `feat/PROJ-123-add-pagination`)
  - PR title/footer: includes `PROJ-123` so Jira/Linear's native GitHub/GitLab integration auto-links the PR with zero outward tracker API calls.
- **Card UI:** Shows clickable PR pill (`#412` / icon) and repo badge (only when workspace has >1 folder). Streams view adds optional `Wave`, `Repo`, and `PR` columns.

---

## 5. Phase 2 — Stories as Workstreams & Pull-Only Tracker Intake (Lean I)

Turns Kleron into a **Swiss army knife over external PM tools** without becoming Jira 2.0.

### 5.1 Shared Data Shapes (`src/shared/trackers.ts`)

```ts
export type TrackerProvider = 'jira' | 'github' | 'linear' | 'link'
export type TicketStatusCategory = 'todo' | 'in-progress' | 'done' | 'unknown'

export interface NormalizedSubtask {
  key: string
  title: string
  statusCategory: TicketStatusCategory
  url?: string
}

export interface NormalizedTicket {
  provider: TrackerProvider
  key: string            // e.g. "PROJ-123", "org/repo#42", "ENG-88"
  url: string
  title: string
  description: string    // plain markdown / normalized text
  statusName: string
  statusCategory: TicketStatusCategory
  labels: string[]
  assignee?: string
  subtasks: NormalizedSubtask[]
  updatedAt: string
  fetchedAt: string
}

export interface WorkstreamTicketBinding {
  provider: TrackerProvider
  key: string
  url: string
  /** Last fetched snapshot, cached locally in SQLite (not dumped into workstreams.json). */
  lastFetchedAt?: string
  /** Set when a refresh detects field changes compared to the baseline snapshot. */
  hasDrift?: boolean
}
```

`Workstream` gains one optional field: `ticket?: WorkstreamTicketBinding`. The full `NormalizedTicket` snapshot and baseline live in per-project SQLite (`ticket_snapshots`) so `workstreams.json` stays tiny and readable.

### 5.2 Adapter Interface (`src/main/services/trackers/`)
One pull-only interface implemented per provider:

```ts
export interface TrackerAdapter {
  readonly provider: TrackerProvider
  parseLink(url: string): { key: string; url: string } | null
  fetch(ref: { key: string; url: string }): Promise<NormalizedTicket>
  search?(query: string): Promise<NormalizedTicket[]> // "Assigned to me" / quick search picker
}
```

- **Jira adapter:** Supports both **Jira Cloud** (base URL + email + API token) and **Jira Server / Data Center** (base URL + Personal Access Token), stored globally in `SecretsService`. Fetches Story fields, ADF/wiki description converted cleanly to markdown, labels, and child sub-tasks.
- **GitHub Issues adapter:** Uses existing `gh` CLI auth when available (zero token setup!), falling back to a `SecretsService` PAT.
- **Linear adapter:** GraphQL API key in `SecretsService`.
- **Link-only adapter:** Implements `parseLink` only — any URL (Asana, Azure DevOps, Shortcut, Notion) works as a labeled reference with zero setup.

### 5.3 Story-to-Workstream UX (Manual + Agent-Assisted)
1. **Import / Bind flow:** Paste any ticket URL (or pick from *"Assigned to me"*) in the Workstream drawer or Command Palette → creates a new Workstream (or binds an existing one) with `ticketKey` badge.
2. **Workstream Ticket View:** Inside `KanbanWorkstreamDetail.vue`, a collapsible **Ticket** tab/section displays the Story's description, status, labels, and sub-tasks right beside your local cards.
   - **Manual path (zero AI):** One-click **"+ Card"** next to any Jira sub-task creates a local card pre-linked with that sub-task's `ticketKey` and title.
   - **Interactive Refinement / Breakdown path (agent-assisted):** A **"Refine / Break down in chat"** button opens a normal chat seeded with the Story snapshot + existing cards in the Workstream + workspace repo list. The agent helps you:
     - Audit/sharpen the **business case** and **acceptance criteria** (ready to copy back into Jira if the Story was vague),
     - Normalize labels and identify dependencies/waves across repos,
     - Propose and create child cards through standard gated `kleron_kanban_create_card` calls once you've iterated together in chat.
3. **Lightweight Card Description Structure:** Optional quick-insert template in `KanbanCardEditor` (`Business case` / `Acceptance criteria` / `Notes`) so manually authored cards stay crisp too.
4. **Copy Status Summary:** One button on a Workstream copies a clean markdown summary (grouped by Wave / Status, with PR links and completed acceptance criteria) ready to paste into Jira comments or standup.
5. **Quiet Drift Check:** Manual refresh button + passive focus refresh (~5 min TTL). If the ticket's title, description, status, or sub-tasks changed since you pulled it, show a subtle **"Ticket updated"** pill on the Workstream that opens a simple before/after diff modal with *"Mark reviewed"*.

---

## 6. Phase 3 — Workspace-Wide Trust & Control Primitives (E1 + Core G)

Built as general Kleron Editor / Git / Agent features, surfaced naturally on Kanban cards.

### 6.1 Inline Diff Review (`E1`)
- **Review tab:** Clicking *"Review changes"* on a Kanban card, a chat Changes card, a worktree, or a Squad job opens a `DiffTab` in **Review mode** with a changed-files rail on the left and a single verdict bar (`Approve` / `Request changes`) at the top.
- **Comment gutter:** Hovering a line shows a `+` gutter trigger; click for one line, shift-click/drag for a range. Threads render as CodeMirror block widgets directly below the range's last line.
- **SQLite comment store (`review_comments`):** Keyed by worktree/branch + optional `cardId`, storing file, line range, commit/diff hash written against, author (`user` | agent/familiar), replies, and `resolved`. Threads on edited lines stay anchored to their commit and mark *outdated*; untouched lines carry forward.
- **Batched submission:** Comments stay local drafts until you click **Request changes**, which sends **one structured markdown brief** (grouped by file: `path:line`, quoted snippet, comment, thread ID) into the bound chat/job. The agent answers threads via one tool: `kleron_review_reply({ threadId, reply, addressed })`.
- **Optional future add-on (no column):** A single **"Ask agent to review"** button in the verdict bar that runs a read-only pass (optionally a different model brand) and inserts draft comments into the exact same gutter for the human to keep, edit, or delete before sending.

### 6.2 Local CI Merge Gate (`Core G`)
- Record the working tree's **diff hash** on every `CheckRun` in `runStore.ts`.
- Next to worktree Merge, Changes card Apply, and Squad landing, show inline status: *"Checks passed · 8m ago · same diff"* (with *Rerun*). Green merges with no extra click.
- Red blocks landing with **"Send back to agent"** and **"Land anyway"** (logged). Checks marked `blocking: "hard"` in `.kleron/checks.json` omit *"Land anyway"*.
- Pre-push runs `push`-stage checks before Kleron's own Push / Create PR actions (never touches `.git/hooks/`).
- Run chip popover shows the card's last 5 runs (20 retained in SQLite, pruned when Done).

---

## 7. Phase 4 — Passive Work Logs & Tempo Bridge

Directly targets the weekly enterprise time-tracking tax without nagging timers or cloud dependencies in core.

### 7.1 Local Work Log Ledger (`work_logs` in per-project SQLite)

```ts
export interface WorkLogEntry {
  id: string
  cardId?: string
  workstreamTag?: string
  /** Resolved Jira/external key (card.ticketKey ?? workstream.ticket?.key). */
  ticketKey?: string
  startedAt: number
  endedAt: number
  durationSec: number
  description: string
  source: 'auto' | 'manual'
  /** Set once pushed or explicitly marked logged in Tempo. */
  loggedAt?: number
  externalWorklogId?: string
}
```

### 7.2 Zero-Nag Capture
- **Passive activity tracking (opt-in setting `kanban.timeTracking.enabled`, off by default, `minTier: 'nimble'`):**
  - When a card is active (`In Progress` with an active worktree/chat/editor session in its repo, or explicitly selected as the active task in the bottom bar), Kleron records coarse activity intervals locally, pausing automatically after idle timeout (default 10 min) and merging contiguous fragments on the same card.
  - Also supports a plain **Start / Stop** button on any card or in the bottom bar for manual devs who prefer explicit tracking.
- **Auto-drafted descriptions:** Pre-fills `description` from the card title + commit subjects made during that window, fully editable before export.

### 7.3 Timesheet View & Tempo-Friendly Export
- **Timesheet drawer / view** (accessible from Kanban toolbar or Command Palette): Daily and weekly rollup grouped by `ticketKey` (e.g., `PROJ-123 · 3h 15m`), with configurable rounding (exact / 15m / 30m), inline edit/merge/split, and an **unassigned bucket** for work not linked to a ticket.
- **Zero-API Day-1 workflow (for locked-down Tempo orgs):**
  - One-click copy per row (ticket key, rounded duration, drafted description) or full daily/weekly table, plus CSV export.
  - Direct link on each ticket row to open the Jira issue / Tempo My Work view, plus a local **"Mark logged"** toggle (`loggedAt`) so you never lose track of what's already been entered.
- **Optional Worklog Push (opt-in, always human-reviewed):**
  - **Jira Cloud native worklog API** (`POST /rest/api/3/issue/{key}/worklog`) reusing the Phase 2 Jira token — in many Jira Cloud + Tempo setups, Jira native worklogs sync into Tempo automatically without needing a separate Tempo API token.
  - **Tempo Cloud API v4** (`POST https://api.tempo.io/4/worklogs`) remains an optional second provider for orgs where Tempo API tokens are enabled.
  - Never silent background submission; submitted entries stamp `loggedAt` + `externalWorklogId` to prevent duplicates.
  - Designed cleanly enough to live as a lightweight drawer or a first-party Panel Widget without bloating core Kanban chrome.

---

## 8. Phase 5 — Lightweight Spec Reconciliation (Simplified C)

Closes the loop for projects that use Kleron's Wiki specs alongside Kanban:
- On any Workstream with `spec` set, a **"Reconcile spec"** action gathers the Workstream's `Done` cards (titles, bodies, linked PR summaries / commit messages) and asks an agent to compare them against the linked Wiki doc.
- Proposed edits open in `DiffTab` (standard file diff) — accept, tweak, or discard. Zero background triggers, zero `^block-id` anchors, zero unapproved wiki writes.

---

## 9. Experience Modes Matrix

Per [[spec-experience-modes]] governance:

| Feature / Setting | Lite | Nimble | Advanced | Notes |
|---|---|---|---|---|
| 5-column Kanban board + `Blocked` flag | ✓ | ✓ | ✓ | Calm default everywhere |
| `Agent To Do` column | – | – | Only when `familiar.enabled` | Hidden until Squad is on |
| Local / gitignored board (`H`) | ✓ | ✓ | ✓ | Default for new projects |
| Local CI checks & Merge Gate (`F`, `G`) | – | ✓ | ✓ | Opt-in via `.kleron/checks.json` |
| Inline Diff Review (`E1`) | ✓ | ✓ | ✓ | Works on Changes card in Lite too |
| External Tracker Intake (`I`) | – | ✓ | ✓ | Off/unconfigured until a provider is connected |
| Passive Work Logs / Tempo | – | ✓ (off by default) | ✓ (off by default) | Opt-in setting |
| Multi-repo card `repo` field | – | – | ✓ | Shown only when workspace has >1 folder |

---

## 10. Explicit Non-Goals

To keep Kanban sharp and prevent another spiral into enterprise/factory bloat:
- **No trigger columns** (`Agent Planning`, `Verify`, `Agent Review`, or custom trigger columns).
- **No autonomous multi-round bot-vs-bot code review loops.**
- **No automated outward writes to Jira / Linear / GitHub Issues** (Tempo worklog submission is the sole opt-in external write, and only on explicit human click after review).
- **No Obsidian `^block-id` auto-injection** or wiki writes prior to user approval.
- **No team/multiplayer/cloud board sync in core** (Golden Rule 3).
- **No Hub decisions inbox** until real cross-space bottlenecking demands it.

---

## 11. Delivery Order (Locked)

1. **Phase 0 — Strip & Reset** (on `0-29-0/integration`): Remove `^block-id`/chips, `Agent Planning`, `kleron_plan_propose`/`pending_plans`, `Verify` column, and `watch`; land the 5-column board, `Blocked` flag, in-place `In Review` checks, and `KanbanCard.vue` cleanup.
2. **Phase 1 — Local Board & Wave/PR Tracking:** Local board defaulting to `.git/info/exclude` (`H`) + card `wave`/`repo`/`branch`/`prUrl`/`ticketKey` + branch/PR naming helpers.
3. **Phase 2 — Tracker Intake (`Lean I`):** Jira (Cloud + Server/DC), GitHub Issues, Linear, Link-only → Story-as-Workstream view, 1-click sub-task promotion, interactive chat refinement, copyable status summary, quiet drift diff.
4. **Phase 3 — Inline Diff Review (`E1`) & Merge Gate (`Core G`):** Workspace-wide `DiffTab` inline review + diff-hash check reuse and merge/pre-push gates.
5. **Phase 4 — Passive Work Logs & Tempo Bridge:** Local `work_logs` ledger, timesheet rollup, copy/CSV, and opt-in Tempo submission.
6. **Phase 5 — Spec Reconciliation:** One-click "Reconcile spec" diff for Workstreams linked to a Wiki doc.

---

## 12. Open Questions

1. ~~Jira / Tempo flavor~~: settled 2026-12-05 — **Jira Cloud**, no Tempo API access. Phase 2 targets Jira Cloud REST API v3 first; Phase 4 leads with the zero-API timesheet rollup (copy/CSV + "Mark logged" + deep link) and optional Jira Cloud native worklog push (`POST /rest/api/3/issue/{key}/worklog`), which often syncs into Tempo without a Tempo token.
2. ~~Delivery order~~: settled 2026-12-05 — **Lean I** comes ahead of **E1 + Core G** (Phase 2 before Phase 3).
3. ~~Local Board exclude mechanism~~: settled 2026-12-05 — default to `.git/info/exclude` (zero diff in company repos), with `.gitignore` as an option.
4. ~~Retiring `spec-spec-to-ship.md`~~: settled 2026-12-05 — marked superseded in [[spec-spec-to-ship]].
