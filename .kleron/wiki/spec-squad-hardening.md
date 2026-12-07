---
title: 'Spec: Squad Operational Hardening'
created: '2026-12-07T15:53:18.091Z'
updated: '2026-12-07T15:53:18.091Z'
---
# Spec: Squad Operational Hardening

**Status:** Locked for implementation, 2026-12-07. Workstream **WS52**.
**Related:** [[spec-familiar-squad]], [[spec-settings-squad]], [[spec-kanban-v2]], [[spec-spec-to-ship]], [[spec-settings-routing]], [[spec-notifications]].

---

## Why

Day-to-day usage of Familiar Squad uncovered six operational rough edges that make autonomous runs noisy, unpredictable, or prone to bypassing Kleron's newer guardrails (Checks, Smart Routing):

1. **Parked jobs pile up invisibly and flood on resume.** Pausing Squad or a Familiar doesn't stop schedules or card routing from creating new jobs that immediately park (`parkedBy: 'pause'`). There is no UI to view or clear parked jobs, `parkedBy: 'lost'` jobs stay stranded forever, and every resume button immediately drains the backlog without asking.
2. **Background jobs inherit the last interactive chat model & effort.** All five built-in Familiars ship with `agent: null`, there is no `effort` field on Familiars/Jobs, and `KanbanCard.agent` / `effort` are ignored by Squad. Every unset job falls through `chat.createConversation()` to `chat.lastComposerSelection` (often Opus + high/max effort).
3. **Cards and scheduled passes are not model-routed.** `SquadRouting` + Jev pick *which Familiar* owns a card, never *which model or tier*. Smart Routing (`resolveDelegateModel`) is never wired into Squad job launches, so lightweight hygiene tasks never drop to Haiku/Sonnet.
4. **Manual lint/test instructions duplicate automatic `In Review` Checks.** Built-in playbooks and repo docs still tell agents/Familiars to run lint/typecheck/tests manually before finishing, duplicating `.kleron/checks.json` runs triggered on `In Review`. Additionally, the five built-in Familiar names (`Vivi`, `Cid`, `Eiko`, `Cecil`, `Rydia`) belong to SquareEnix IP and need clean original names alongside the playbook migration.
5. **"Needs you" has no batching across Kleron, Discord, or ntfy.** Single-target asks (e.g., 23 stale branch deletions from a Monday hygiene run) generate 23 individual Needs You rows, 23 hover-peek cards, 23 Discord `<@owner>` pings, and 23 priority-4 phone pushes.
6. **Familiar `In Review` check-failure bounce-back breaks on common paths.** Cards on workstreams with `integrationBranch` (`job.base`) auto-land unchecked straight into `Done` (bypassing `In Review` and `VerifyFlow`), mid-turn `in-review` moves run checks in the main checkout and drop bounce-backs, manual `checks:run` bypasses `VerifyFlow`, and GitHub Actions CI failures on open PRs are not detected.

---

## Locked Decisions

| # | Decision |
|---|---|
| SH1 | **Built-in Familiar rename (non-IP):** `vivi` → **`pip`** (**Pip**, Development, orange frog), `cid` → **`orin`** (**Orin**, Project management, slate owl), `eiko` → **`nora`** (**Nora**, App QA & design, violet rabbit), `cecil` → **`maren`** (**Maren**, Docs & releases, pastel stone cat), `rydia` → **`sage`** (**Sage**, Professor, emerald fox). Existing installs migrate automatically and idempotently on startup. |
| SH2 | **Checks-first prompts:** Remove manual check-running instructions from built-in playbooks (`builtIns.ts`) and migrate untouched seeded files. Inject an explicit Checks-first rule into `jobBrief.ts` and `useKickoff.ts` whenever `.kleron/checks.json` exists. Update this repo's `AGENTS.md` and `.agents/skills/task-lifecycle/SKILL.md`. |
| SH3 | **Queueing while paused is opt-in:** Add setting `familiar.squad.queueWhilePaused` (`boolean`, default `false`). While `false`, a paused Squad or paused Familiar does not fire scheduled triggers and does not claim/park new `Agent To Do` cards (cards remain waiting in `Agent To Do`). |
| SH4 | **Parked jobs are inspectable, clearable, and resume-confirmed:** Users can list and cancel individual parked jobs or clear all parked jobs cleanly (without turning them `stuck`). Resuming Squad or a Familiar that has parked jobs prompts to **Resume & run**, **Clear parked & resume**, or **Cancel**. |
| SH5 | **Strict 4-tier model & effort hierarchy (never `chat.lastComposerSelection`):** **1. Job / Card defined** (`card.agent` / `card.effort` or explicit job override) → **2. Smart Routing** (when enabled and yields a model) → **3. Familiar Default** (`familiar.agent` / `familiar.effort`) → **4. Squad Default** (`familiar.squad.defaultAgent` / `familiar.squad.defaultEffort`, falling back only to `chat.defaultModel` if unset). |
| SH6 | **Unified agent IDs:** Settings, Familiar frontmatter, and dispatch standardize on `AgentConfig.id` (e.g., `claude-sonnet`), while `parseFamiliarAgent()` remains backward-compatible with legacy `brand:model` and `brand` strings. |
| SH7 | **Effort supported end-to-end:** Squad default effort, per-Familiar effort override, card effort, and Smart Routing tier effort plumb through `Job` → `HubDispatch` → `chat.createConversation()` (never reading `sticky.effort`). |
| SH8 | **Defense-in-depth "Needs you" batching:** Deduplicate open identical asks, support batch display + bulk actions (`squad:act-asks`) in `HubNeedsYou.vue` for ≥2 open asks sharing `(familiar, kind[, jobId / targetKind])`, cap `FamiliarPeek.vue`, coalesce Discord asks over a short window into one embed + one `<@owner>` mention with batch buttons, and coalesce ntfy bursts into one push per `(familiar, space)`. |
| SH9 | **Cards stay in `In Review` after checks pass:** Do not auto-land `integrationBranch` (`job.base`) jobs straight to `Done` before checks. Finished card jobs enter `In Review` so `VerifyFlow` runs `.kleron/checks.json` on `job.worktree`; passing cards stay in `In Review` awaiting PR merge / human sign-off. |
| SH10 | **Squad owns card status on active jobs:** Familiars cannot prematurely move their own card to `in-review` mid-turn (preventing `job.state === 'running'` misses and wrong-directory check runs). `VerifyFlow` normalizes root comparison with `path.resolve`, wires manual `checks:run` on `In Review` cards, uses a dedicated `## Checks failed` retry prompt with a ~6,000-char digest cap, resets `verifyTries` on pass, and emits a `checks-failed` thread event. |
| SH11 | **GitHub Actions CI bounce-back:** Extend `SquadReviews` to inspect `statusCheckRollup` alongside PR merge state while `job.state === 'in-review'`. On a completed failing check for the current `headRefOid`, pull a capped failure digest and bounce the Familiar back into its worktree to fix, push, and return to `In Review` (deduped per `headRefOid`, bounded by `familiar.squad.maxTries`). |

---

## §1 Built-in Familiar Rename, Migration & Checks-First Prompts

### 1.1 Rename Map

| Old ID / Name | New ID / Name | Domain | Avatar | On by default |
|---|---|---|---|---|
| `vivi` / Vivi | `pip` / **Pip** | Development | orange frog (amber accent) | `true` |
| `cid` / Cid | `orin` / **Orin** | Project management | slate owl | `true` |
| `eiko` / Eiko | `nora` / **Nora** | App QA & design | violet rabbit | `false` |
| `cecil` / Cecil | `maren` / **Maren** | Docs & releases | pastel stone cat | `false` |
| `rydia` / Rydia | `sage` / **Sage** | Professor (`code: false`) | emerald fox | `false` |

Update all production references:
- `src/main/familiar/squad/builtIns.ts` (`PIP`, `ORIN`, `NORA`, `MAREN`, `SAGE`, `ORIN_BRIEF_SECTION = 'Morning pass'`, cross-references inside playbooks, and Sage's wiki doc names: `sage-digest-<YYYY-MM-DD>`, `personal/sage-quiz-log`).
- `src/main/familiar/squad/crossSpaceBrief.ts` (`BRIEF_FAMILIAR = 'orin'`).
- `src/main/familiar/squad/squadPings.ts` (`job.familiar === BRIEF_FAMILIAR && section === ORIN_BRIEF_SECTION`).
- `src/main/familiar/squad/squadListMain.ts` (`carryBriefSchedule` targets `'orin'`).
- `src/shared/settings/metadata.ts` & `src/shared/settings/sections.ts` (descriptions & search keywords).
- Tests, comments, and docs referencing the old names.

### 1.2 Idempotent Startup Migration (Existing Installs)

Run once before `SquadRoster.start()` and `SquadHost.start()` (guarded by a migration marker in `~/.kleron/familiars/.seeded.json` / `squad.db` SQL migration):
1. **Domain files (`~/.kleron/familiars/`)**: For each `(oldId, newId)` where `<oldId>.md` exists and `<newId>.md` does not:
   - Rename `<oldId>.md` → `<newId>.md`.
   - Update frontmatter `id: <oldId>` → `id: <newId>` and `name: <OldName>` → `name: <NewName>` (only if name still matches the old built-in name).
   - Update untouched built-in cross-references in the playbook body (e.g. `Vivi looks after` → `Pip looks after`, `Leave code to Vivi.` → `Leave code to Pip.`, `rydia-digest-` → `sage-digest-`, `personal/rydia-quiz-log` → `personal/sage-quiz-log`).
   - **Checks-first playbook cleanup**: In `pip.md`, replace the exact unchanged built-in phrase `", and run the project's checks before you finish"` with `""` and remove the exact line `"- A check fails twice for the same reason."` if present. Never clobber custom user edits.
2. **`.seeded.json`**: Replace old built-in IDs with new IDs so old names aren't offered under "Restore removed built-ins" and migrated built-ins aren't re-seeded as duplicates.
3. **Memory folders (`~/.kleron/familiars/memory/`)**: For each `(oldId, newId)`, rename `memory/<oldId>/` → `memory/<newId>/` when target doesn't exist (and update `scope` frontmatter inside moved files if it names the old ID).
4. **`squad.db` migration**: Update existing rows in `squad_jobs.familiar`, `squad_asks.familiar`, `squad_routes.familiar` (and JSON `options`), `squad_pauses.target`, `squad_handoffs.familiar`, `squad_briefs.familiar`, `squad_schedule_state` keys, and `connector_webhooks` speaker keys from old IDs to new IDs so history, pauses, and webhooks stay intact.

### 1.3 Checks-First Runtime Briefs & Repo Docs

- **`src/main/familiar/squad/builtIns.ts`**:
  - Pip `## Agent To Do cards`: remove `"and run the project's checks before you finish"`; keep focus on reading linked docs and scoping the change to the card.
  - Pip `## Hand back when`: remove `"- A check fails twice for the same reason."` (`VerifyFlow` + `maxTries` own retry caps).
- **`src/main/familiar/squad/jobBrief.ts`**:
  - Accept `hasChecks?: boolean` on `JobSubject` (`kind: 'card'`) — set by `SquadHost.startJob()` via `verifyFlow.verifies(spaceRoot)`.
  - When `hasChecks` is true, add to `## How this job runs`:
    > `- Do not run project-wide lint, typecheck, or test suites at the end of your turn: Kleron runs .kleron/checks.json automatically when your card enters In Review and will return any failures to you to fix.`
  - *(Note: targeted single-file test runs while debugging a specific fix remain allowed; this stops redundant end-of-turn full-suite shell runs.)*
- **`src/renderer/src/composables/useKickoff.ts`**:
  - When the active project has `.kleron/checks.json`, add the same concise line under `## Lifecycle & sign-off rules` alongside `kleron_task_in_review`.
- **Repo instructions**:
  - Update `AGENTS.md` line 128 and `.agents/skills/task-lifecycle/SKILL.md` lines 55–57 to defer end-of-turn lint/typecheck/tests to Kleron's `In Review` Checks when working inside Kleron (keeping manual command notes for standalone/release/merge contexts).

---

## §2 Parked Jobs Management, `queueWhilePaused` & Safe Resume

### 2.1 Setting: `familiar.squad.queueWhilePaused`

- **Schema**: `src/shared/settings/types.ts`, `defaults.ts`, `metadata.ts`:
  - Key: `familiar.squad.queueWhilePaused`
  - Type: `boolean`, default: `false`
  - Group: `'squad'`, `tier: 'ungated' // sub-setting of familiar.enabled`
  - Label: `"Queue Squad jobs while paused"`
  - Description: `"When off, scheduled triggers and Agent To Do cards wait instead of stacking parked jobs while the squad or a Familiar is paused."`
- **Behavior when `false` (default)**:
  - `SquadSchedules`: `active()` returns `false` when `pauses.squad || pauses.familiars.has(f.id)`. Schedules don't fire or stack parked slots while paused (matching switched-off Familiars).
  - `SquadRouting`: `candidates()` excludes paused Familiars (and returns `[]` when `pauses.squad` is true) unless the card was explicitly dragged onto a Familiar by the user (`by === 'you'`). Cards stay cleanly in `Agent To Do` and route automatically once resumed!
  - Existing `running` jobs paused mid-flight still park with `parkedBy: 'pause'` so work is never lost.
- **Behavior when `true`**: Preserves current behavior (triggers/cards enqueue and immediately park with `parkedBy: 'pause'`).

### 2.2 Backend: List, Cancel & Clear Parked Jobs

- **`SquadHost` (`src/main/familiar/squad/SquadHost.ts`)**:
  - `listParkedJobs(familiar?: FamiliarId): Job[]` — returns all `state === 'parked'` jobs (including `parkedBy: 'pause' | 'quit' | 'allowance' | 'lost'`), oldest first.
  - `cancelJob(id: string): boolean` — cleanly cancels a `queued` or `parked` job:
    - Closes any open `spend` or `stuck` asks belonging to `id` (`state: 'dismissed'`).
    - Cancels/resets its open `CardRoute` (if any) cleanly without setting `stuck` or filing a Needs You ask; if the card was moved to `in-progress` (started-then-parked), leaves card handling explicit (or returns card to `agent-todo` / `todo` — default: return unstarted route to cancelled, and for started parked jobs release squad hooks on worktree if present and move card to `todo` so it doesn't silently re-queue).
    - Deletes the job row (if unstarted, `startedAt === undefined`) or marks it cancelled/ended cleanly (new terminal state or `done` with `waitReason: 'Cleared while parked'` — prefer deleting unstarted jobs and marking started jobs `endedAt: now(), state: 'done', parkedBy: null, waitReason: 'Cleared by you'`, or adding `'cancelled'` to `JobState` so history stays accurate and `prune()` cleans it!). **Use `'cancelled'` in `JobState`** — clean, explicit, ignored by `OPEN_JOB_STATES`, pruned by `SquadStore.prune()`.
  - `clearParkedJobs(opts?: { familiar?: FamiliarId; reasons?: JobParkedBy[] }): number` — cancels all matching `parked` jobs in one pass, emits one `onChange()`, returns count cleared.
- **IPC (`src/main/familiar/squad/squadMain.ts`, `src/shared/ipc/contract.ts`, `src/preload/domains/squad.ts`)**:
  - `squad:list-parked` `(familiar?: FamiliarId) => Job[]`
  - `squad:cancel-job` `(jobId: string) => boolean`
  - `squad:clear-parked` `(opts?: { familiar?: FamiliarId }) => number`
  - Update `squad:remove` (`squadListMain.ts`) error message or allow clearing unstarted parked jobs before removing a Familiar.

### 2.3 UI: View, Clear & Resume Confirmation

- **Parked Jobs Popover (`HubSquadBox.vue` & `FamiliarPeek.vue`)**:
  - In `HubSquadBox.vue`, turn the paused banner's `N jobs parked` segment into an interactive `UPopover` / `UButton` (`View parked`) listing each parked job (Familiar avatar, title, space name, `parkedBy` badge, created time, single-row `Clear` icon button) plus a footer **`Clear all (N)`** button.
  - Also surface a `Parked (N)` badge/popover even when unpaused if any `parkedBy: 'lost'` or `'allowance'` jobs exist (so stranded `'lost'` jobs are finally visible and clearable!).
  - In `FamiliarPeek.vue`, show a `Parked (N)` link/clear button when that Familiar has parked jobs.
- **Resume Confirmation Modal (`SquadResumeModal.vue`, using `UModal`)**:
  - Triggered from all renderer resume entrypoints (`HubSquadBox.vue`, `FamiliarTiles.vue`, `useFamiliarControls.ts`) whenever resuming Squad or a Familiar that has `>= 1` parked job (`parkedBy === 'pause'`).
  - Lists the parked jobs (title, Familiar, space, whether already started mid-run vs never started) with three clear actions:
    1. **`Clear parked & resume`** (primary/warning when all are unstarted or user wants a clean slate)
    2. **`Resume & run (N)`** (picks up parked jobs as before)
    3. **`Cancel`**
  - When `parked === 0`, resume remains instant with no modal.
  - For the system tray menu (`uptime.ts`), when parked jobs exist, offer two tray items: `Resume squad (run N parked)` and `Clear N parked & resume` (or focus the window to confirm).

---

## §3 Hierarchical Model & Effort Resolution + Smart Model Routing

### 3.1 Strict 4-Tier Precedence (SH5)

When `SquadPump` resolves the `(agentId, effort, routedReason)` for a job:

```
1. Job / Card defined     (card.agent / card.effort, or explicit job override)
        ↓ if unset
2. Smart Routing          (when agents.delegator.router.enabled && router returns a model)
        ↓ if off / unset / unavailable
3. Familiar Default       (familiar.agent / familiar.effort in ~/.kleron/familiars/<id>.md)
        ↓ if null / unset
4. Squad Default          (familiar.squad.defaultAgent / familiar.squad.defaultEffort)
        ↓ fallback only if Squad Default is empty/unavailable
5. App default model      (chat.defaultModel, never chat.lastComposerSelection)
```

- **Effort resolution**: Resolved alongside the winning agent, clamped to the winning agent's supported brand efforts via `brandEfforts()` / `effortOptionsFor()` (`src/shared/agents/chatBounds.ts` — e.g. `max`/`ultracode` are Claude-only):
  - Level 1: `card.effort` (if set)
  - Level 2: Smart Routing tier → default effort mapping (`local`/`cheap` → `'low'`, `standard` → `'medium'`, `strong` → `'high'`) when Smart Routing chose the model and no card effort was set
  - Level 3: `familiar.effort` (if set)
  - Level 4: `familiar.squad.defaultEffort` (if set, else `null` = provider default)
- **Zero `stickyComposerSelection` bleed**: `useHubDispatch.ts` passes explicit `agentId` AND explicit `effort` (including `effort: null` when cleared) to `chat.createConversation()`, which only falls back to `stickyComposerSelection()` when `opts.agentId === undefined` / `opts.effort === undefined` (interactive user chats).

### 3.2 Settings & Familiar File Schema

- **New Settings (`src/shared/settings/types.ts`, `defaults.ts`, `metadata.ts`)**:
  - `familiar.squad.defaultAgent`: `string` (default `'claude-sonnet'`, `tier: 'ungated' // sub-setting of familiar.enabled`).
  - `familiar.squad.defaultEffort`: `EffortLevel | null` (default `'medium'`, `tier: 'ungated' // sub-setting of familiar.enabled`).
  - `familiar.squad.smartRouting`: `boolean` (default `true`, `tier: 'ungated' // sub-setting of familiar.enabled`) — lets Squad use Smart Routing (when `agents.delegator.router.enabled` is on) between Level 1 (Card) and Level 3 (Familiar Default); turning it off skips straight from Card → Familiar → Squad Default.
- **Settings UI (`SettingsSquad.vue` & `SquadFamiliarPage.vue`)**:
  - In `SettingsSquad.vue`: filter non-numeric `familiar.squad.*` keys (`defaultAgent`, `defaultEffort`, `queueWhilePaused`, `smartRouting`) out of the auto-generated `CAPS` numeric loop! Add a clean **Model & behaviour** section above **Caps** with:
    - Default agent (`AgentSelector.vue`, matching `SettingsChat.vue`)
    - Default effort (`USelect`, brand-filtered to the chosen default agent, with `__default__` sentinel)
    - Smart Routing toggle (`familiar.squad.smartRouting`, with hint noting whether `Settings → Routing` Smart Routing is currently enabled)
    - Queue jobs while paused toggle (`familiar.squad.queueWhilePaused`)
  - In `SquadFamiliarPage.vue`: add a **Model** section (between Look and Domain) with:
    - Override agent (`AgentSelector.vue` + clear `×` button, placeholder showing `Squad default (<model>)`)
    - Override effort (`USelect`, brand-filtered to effective agent, placeholder showing `Squad default (<effort>)`)
- **Familiar File (`src/shared/familiar/squad.ts`, `familiarFile.ts`, `SquadRoster.ts`, `squadListMain.ts`)**:
  - Add `effort?: EffortLevel | null` to `Familiar`.
  - Add `withAgent(raw, agent)` and `withEffort(raw, effort)` writers in `familiarFile.ts`, `setAgent` / `setEffort` on `SquadRoster`, and IPC `squad:set-agent` / `squad:set-effort`.
  - Update `parseFamiliarAgent()` to accept **both** `AgentConfig.id` (`claude-sonnet`, `codex-gpt-5.4`, `openrouter:...`) and legacy `brand:model` / `brand` strings cleanly.

### 3.3 Smart Model Routing for Squad Jobs

- **Task-class & tier hints by job kind**:
  - Scheduled hygiene / brief / docs / professor passes (`trigger` is a `SquadScheduleTrigger` or `isHubJob(job)`):
    - Morning brief (`Orin`), Monday hygiene (`Pip`), Docs pass (`Maren`), Weekly digest / quizzes (`Sage`) → `taskClass: 'read-digest'` or `'writing'`, `maxTier: 'standard'` (preferring `cheap` / Haiku or `standard` / Sonnet over Opus).
    - Design pass (`Nora`) → `taskClass: 'review'`, `maxTier: 'standard'`.
  - Card jobs (`trigger === 'agent-todo'`):
    - Pass card title + body excerpt + `taskClass` (`'codegen'` for code Familiars, `'writing'` for docs/PM, `'review'` for QA) into `resolveDelegateModel()` so Jev/Smart Routing selects `cheap` (Haiku), `standard` (Sonnet), or `strong` (Opus) based on actual task complexity!
  - Thread messages (`trigger === 'message'`): `taskClass` derived from Familiar domain, routed normally.
- **Mapping `DelegateId` → Runnable `AgentConfig.id`**:
  - Add a shared, tested mapper (e.g. `delegateIdToAgentId(delegateId, availableAgents)`):
    - `claude:haiku` → `claude-haiku` (or matching Claude Haiku catalog entry)
    - `claude:sonnet` → `claude-sonnet`
    - `claude:opus` → current Claude Opus catalog entry
    - `codex:<model>` / `cursor:<model>` / `openrouter:<model>` / `vercel-gateway:<model>` / `ollama:<model>` → matching `AgentConfig.id` (falling back cleanly to Familiar/Squad default if the routed delegate has no runnable full-chat agent!).
- **Record & display on `Job`**:
  - Store resolved `agentId?: string`, `effort?: EffortLevel | null`, and `routeReason?: string` on `Job` (new SQLite migration `013_squad_job_model.sql`) so the job header/brief shows which model ran and why (e.g. `"claude-haiku · Smart Routing (cheap)"`, `"claude-sonnet · Card"`, `"claude-sonnet · Squad default"`).

### 3.4 Companion Bugs Fixed in This Seam

- **`useSquadThreads.ts:154-159`**: Parse `familiar.agent` properly (and fall back to Squad default, not `stickyComposerSelection`) when opening a Familiar's Hub thread.
- **`SquadAllowance.brandFor()`**: Resolve via the new hierarchy (Familiar → Squad Default) so quota reserve and weekly USD allowance checks **always** run before a Familiar's very first job.
- **`squadRouteJev.ts`**: Pass an adequate `timeoutMs` (e.g., `Math.max(settings.timeoutMs, 15_000)`) for card/message Familiar routing so Jev slow-mode doesn't spuriously time out at 1500ms.
- **`squadMain.ts`**: Wire `updateCard: updateBoardCard` into `SquadRouting` deps so `SquadRouting.syncCardGit()` is no longer a no-op.

---

## §4 "Needs you" Ask Batching (Kleron UI + Discord + ntfy)

### 4.1 Deduplication & Batch Grouping Rules

- **Open-ask deduplication (`SquadAskFlow.fileAsk`)**:
  - Before inserting a new `delete` ask, check if an `open` `delete` ask already exists for the same `(spaceId, target)` — if so, return the existing record instead of duplicating it across weekly hygiene runs.
  - Same for `handoff` (same `spaceId + title`) and `memory` (same `op + entry.id`).
- **Grouping key (presentation & delivery)**:
  - Group any `>= 2` open asks sharing `(familiar, jobId, kind, subKind)` — where `subKind` is `parseDeleteTarget(ask.target).kind` for `delete` (e.g. `branch`, `card`, `doc`, `file`), or `ask.op` for `memory`, or `ask.kind` otherwise.
  - Also group ≥2 open `route` asks in the same space under a compact collapsible routing group when >3 arrive together.
  - Keeping individual `SquadAskRecord` rows in SQLite preserves partial failure reporting, per-item selection, and individual history while making batching automatic regardless of whether the agent made 1 tool call or 23!
- **Multi-target convenience on `kleron_squad_ask` (optional ergonomic win)**:
  - Also allow `targets?: string[]` on `kind: 'delete'` in `kleron_squad_ask` (which validates and files the batch atomically in one tool call with a single `onChange` notification) so Familiars don't waste 23 tool turns either.

### 4.2 Kleron UI (`HubNeedsYou.vue`, `FamiliarPeek.vue`, Thread)

- **Bulk IPC (`squad:act-asks`)**:
  - `(ids: string[], action: 'do' | 'dismiss') => { succeeded: string[]; failed: { id: string; error: string }[] }`
  - Executes sequentially on `SquadHost` (avoiding git lock races on parallel `git push origin --delete`), emits one `onChange()` at the end, and leaves only failed items open with their error message.
- **Collapsible Batch Card (`HubSquadAskBatch.vue` inside `HubNeedsYou.vue`)**:
  - Renders whenever a group has `>= 2` asks (e.g. `"Delete 23 remote branches · Monday hygiene · 2m ago"`).
  - Collapsed header shows count + summary + primary bulk actions: **`Delete all (23)`** / **`Keep all`** (or for `handoff`: `File all (N)` / `Dismiss all`; for `memory`: `Keep all (N)` / `Dismiss all`).
  - Expanding reveals a compact checklist (`UCheckbox` per item, all checked by default, showing branch/target name in mono + any per-item error) with **`Delete selected (K)`** / **`Keep unselected`** / **`Keep all`**.
- **`FamiliarPeek.vue`**:
  - Show grouped ask summaries (e.g. `"Delete 23 remote branches"`) and cap visible rows at 3 with a `"+N more in Needs you"` footer so the hover popover never overflows.
- **Thread lines (`squadThreadsMain.ts`)**:
  - Coalesce rapid `asked` lines from the same `(jobId, kind)` within a 5s window into one summary line (or update the latest line count) instead of spamming 23 separate system rows in the Familiar's thread.

### 4.3 Discord (`SquadConnector`) & ntfy / OS (`SquadPings`)

- **Discord coalescing window (`src/main/familiar/squad/squadConnector.ts`)**:
  - Replace the 300ms `SYNC_DEBOUNCE_MS` with a **4s ask-coalescing window** (`ASK_COALESCE_MS = 4_000`), flushed immediately when a job transitions out of `'running'`.
  - Unposted open asks from the same `(familiar, jobId, kind, subKind)` with count `>= 2` post as **ONE Discord message** with **ONE `<@owner>` mention**:
    - Title: e.g. `"Wants to delete 23 remote branches"`
    - Lines: first 10 targets listed cleanly + `"...and 13 more (open Kleron to pick individually)"` + `"Job: Monday hygiene"`
    - Buttons (when `answerAsks` is on): `[Delete all (23)]` (`batch:<batchId>:do`) and `[Keep all]` (`batch:<batchId>:dismiss`).
    - Store a `connector_refs` row per constituent `askId` pointing at that single `(channelId, messageId)` (or a `squad_ask_batches` mapping in `squad.db`) so answering either from Discord **or** from Kleron edits that single message cleanly when all constituent asks settle (or updates progress if partially answered in Kleron).
- **ntfy & OS notifications (`src/main/familiar/squad/squadPings.ts`)**:
  - Add a **4s burst buffer** per `(familiar, spaceId)` before calling `notify()`.
  - If 1 ask arrives in the window → existing single-ask push.
  - If `>= 2` asks arrive → **one** push: `"Pip in kleron: 23 items waiting in Needs you."` (priority 4, once!).

---

## §5 Familiar `In Review` Local Checks & GitHub Actions CI Bounce-Back

### 5.1 Local Checks (`.kleron/checks.json` / `VerifyFlow`)

1. **Stop bypassing `In Review` for `integrationBranch` (`job.base`) cards (SH9)**:
   - Remove the immediate `this.land()` auto-land-to-`Done` branch in `SquadPump.pollRunning()` (`squadPump.ts:209-214`) when the job is a card job: finished card jobs transition to `state: 'in-review'` (with `prUrl` if opened, or branch ready on `job.base`), moving the card to `in-review` so `startVerifyOnEntry` → `VerifyFlow` **always** runs `.kleron/checks.json` on `job.worktree`.
   - When checks **pass**, the card **stays in `In Review`** awaiting PR merge or human sign-off (`Done` stays human- or merge-gated).
2. **Prevent mid-turn `in-review` races & fix `jobFor()` (SH10)**:
   - In `kleron_kanban_move_card` and `kleron_kanban_update_card` (`src/main/kleron-tools/kanban.ts`): if `squadJobOf(ctx)` matches `taskId` and `status === 'in-review'`, return a helpful non-destructive note instead of moving early: `"Kleron moves this card to In Review and runs checks automatically when your turn finishes. Commit/push your work and finish your reply."`
   - In `kleron_task_in_review`: detect `squadJobOf(ctx)` too and give the same clear guidance (instead of `noCardError`).
   - In `squadMain.ts` (`verifyFlow.setSquad.jobFor`): normalize paths with `path.resolve(spaceRootOf(j.spaceId)) === path.resolve(pmRoot)` and match the newest job for `cardId` in `['in-review', 'done']` (and guard if a job is somehow still `running` by deferring until it settles).
   - In `kanbanHandlers.ts` (`checks:run`): when a manual check run targets a card currently in `in-review` (pass optional `cardId` on `CheckRunStart`), route through `verifyFlow.start(pmRoot, cardId)` so manual re-runs also trigger bounce-back on failure.
3. **Dedicated Check-Failure Bounce-Back UX**:
   - Add `verifyTries: number` (reset to `0` when checks pass, kept separate from turn crashes, still bounded by `familiar.squad.maxTries`, default `3`) and `verifyFailure?: { digest: string; source: 'local' | 'github-ci'; sha?: string; at: number }` on `Job` (so `CHECKPOINT_MAX = 2,000` never clips the ~40-line digest; cap digest at `6,000` chars).
   - Add a dedicated `## Checks failed` section in `jobPrompt()` (`jobBrief.ts`) when `job.verifyFailure` is set:
     - Clearly states whether Kleron local checks or GitHub Actions CI failed, embeds the full digest, and instructs the Familiar to inspect the errors, fix them in its worktree, commit/push, and finish so Kleron re-runs checks on `In Review`.
   - Emit a distinct `checks-failed` event in the Familiar's Hub thread (`squadThreads.ts` / `SquadJobLine.vue`) showing `"Checks failed — retrying (attempt 2/3)"` with expandable failure headline.
   - Remove dead `SquadRoutingDeps.verifies`.

### 5.2 GitHub Actions CI Failure Bounce-Back (`SquadReviews`)

- Extend `readPrState()` (`src/main/familiar/squad/squadHostIo.ts`) to query:
  ```
  gh pr view <prUrl> --json state,headRefOid,statusCheckRollup
  ```
- Return `{ state: JobPrState; headSha?: string; failedChecks?: { name: string; conclusion: string; detailsUrl?: string }[] }`.
- In `SquadReviews` (`src/main/familiar/squad/squadReviews.ts`):
  - Only act when `state === 'open'` AND **no check is still pending/in-progress** (`IN_PROGRESS` / `QUEUED` / `PENDING`) AND at least one check has a failing conclusion (`FAILURE`, `TIMED_OUT`, `ACTION_REQUIRED`).
  - Dedupe by `(job.id, headSha)`: store `lastCiFailedSha` on `Job` so we never bounce twice for the same commit SHA!
  - Fetch a concise, capped CI failure digest via `gh pr checks <prUrl>` + failed run logs (`gh run view <runId> --log-failed`, tailed/capped to ~4,000 chars, never failing the poll if log fetch fails).
  - Call `host.verifyFailed(job.id, digest, { source: 'github-ci', sha: headSha })` — reusing the **exact same** bounce-back flow (`in-review` → `queued` → card back to `in-progress` → Familiar fixes, pushes new commit, returns to `In Review`, bounded by `familiar.squad.maxTries` → `stuck`).

---

## §6 Card Breakdown & Execution Plan (`WS52`)

| Card | Wave | Scope | Depends On | Primary File Ownership |
|---|---|---|---|---|
| **WS52-1** | Wave 1 | Built-in Familiar rename (`Pip`, `Orin`, `Nora`, `Maren`, `Sage`), startup migration & Checks-first prompts | — | `builtIns.ts`, `crossSpaceBrief.ts`, `SquadRoster.ts`, `jobBrief.ts`, `useKickoff.ts`, `AGENTS.md`, `SKILL.md` |
| **WS52-2** | Wave 1 | Parked jobs control, `familiar.squad.queueWhilePaused`, view/clear UI & resume confirmation modal | — | `squadAllowance.ts`, `squadSchedules.ts`, `SquadHost.ts`, `HubSquadBox.vue`, `FamiliarPeek.vue`, `SquadResumeModal.vue`, `uptime.ts` |
| **WS52-3** | Wave 1 | Squad default agent/effort, per-Familiar overrides, dispatch effort plumbing & thread/cap fixes | — | `settings/*`, `familiarFile.ts`, `SettingsSquad.vue`, `SquadFamiliarPage.vue`, `useHubDispatch.ts`, `stores/chat/conversations.ts`, `useSquadThreads.ts` |
| **WS52-4** | Wave 2 | Squad Smart Model Routing (4-tier hierarchy) + `routeByJev` timeout & `updateCard` wiring | WS52-3 | `squadPump.ts`, `SquadHost.ts`, `SquadRouting.ts`, `squadRouteJev.ts`, `services/delegate/*`, `sql/013_squad_job_model.sql` |
| **WS52-5** | Wave 2 | "Needs you" ask dedupe & batching across Kleron UI, Discord & ntfy | WS52-1 | `squadHostAsks.ts`, `kleron-tools/squad.ts`, `squadConnector.ts`, `squadPings.ts`, `HubNeedsYou.vue`, `HubSquadAskBatch.vue`, `FamiliarPeek.vue` |
| **WS52-6** | Wave 2 | Familiar `In Review` local Checks & GitHub Actions CI failure bounce-back | WS52-1 | `squadPump.ts`, `SquadHost.ts`, `SquadRouting.ts`, `squadReviews.ts`, `squadHostIo.ts`, `verifyFlow.ts`, `kleron-tools/kanban.ts`, `kanbanHandlers.ts` |

**Parallelization / serialization note (per `AGENTS.md`):**
- Shared touchpoints (`src/main/familiar/squad/SquadHost.ts`, `squadMain.ts`, `src/shared/familiar/squad.ts`, `src/preload/domains/squad.ts`, `src/shared/settings/`) should be serialized or rebased cleanly between waves.
- Recommended order today: **WS52-1** first (establishes new Familiar IDs across all tests/files so later diffs don't conflict on renames), then **WS52-2 ∥ WS52-3** (minimal overlap outside `settings/` + `squadMain.ts`), then **WS52-4**, **WS52-5**, and **WS52-6**.
