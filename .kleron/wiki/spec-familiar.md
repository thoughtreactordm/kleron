---
title: 'Spec: Familiar (an always-on agent on your own machine)'
created: '2026-10-24T15:33:41.304Z'
updated: '2026-10-24T15:33:41.304Z'
---
# Spec: Familiar (an always-on agent on your own machine)

Workstream: **WS31 Familiar**. Status: draft 2026-10-24. The user settled the scope in three rounds of questions on 2026-10-24. P0 cards are cut (WS31-1..4). P1+ cards get cut once the P0 findings are written back into this spec and reviewed. Supersedes [[spec-krew]]. Target version: not set.

## 1. Premise

Claude Duet (2026-10-21), Meta Muse (2026-09-08) and xAI Grok Bot (beta, 2026-08) are the same product shape. Each is an agent with its own cloud computer. It keeps working when your devices are off, tracks long-running goals, and checks back when something changes or needs approval. Duet also sends a daily briefing. Each runs one vendor's model in that vendor's cloud.

Familiar is that shape built the Kleron way:

- **Your machine is the agent's computer.** It runs in Kleron on hardware you own, and later as a headless host on a box on your tailnet. There is no Kleron cloud service (golden rule 3).
- **Bring your own models.** Each step is routed across the CLI agents (Claude, Codex, Cursor), ACP (Kiro) and HTTP providers (Ollama, OpenRouter, Vercel). It keeps a reserve on the subscriptions you pay for and prefers local models for cheap steps.
- **Legible by default.** Goals are cards, project knowledge is the wiki, reports are artifacts, code changes live in worktrees, and approvals sit in an inbox. Every run is recorded and can be inspected.
- **Enforced, not just requested.** What it may do without asking is a policy table, enforced at the point where tool calls happen rather than written into the prompt.

It is Kleron's agent, not a general life assistant. Stewardship of your projects comes first, and personal ops ride on the connectors your CLIs already have.

Alternatives considered:

| Option | Why not |
|---|---|
| Integrate a vendor agent (Duet, Grok Bot) | Locked to one vendor's model and cloud, and it can't see Kleron's board, wiki, worktrees or other brands. |
| Hosted Kleron agent service | Puts a cloud service in the core shell, against golden rule 3. |
| Build Krew's multi-agent crew first | Builds peer review, ownership and crews before a single agent can run unattended reliably. The roster becomes a later phase on the same runtime (§12). |
| Background `claude --bg` sessions per task | Claude-only. Rows auto-clean about 5 minutes after exit, and `blocked` maps to `running` forever ([[executors-remote-cli]]). Usable as an executor, not as the host. |
| **Familiar: one user-level agent, main-process runtime, in-app first** | **Chosen.** |

## 2. Locked decisions

Source column: "user" means the user chose it on 2026-10-24. "default" means a proposed default, to be confirmed at the P0 review.

| # | Decision | Choice | Source |
|---|---|---|---|
| D1 | Name | The feature is **Familiar**. You name your own Familiar at setup. It gets a name and a role only, no persona (carries Krew D15). The name Krew is retired because AWS ships an AI product called Krew. | user |
| D2 | Host | **In-app first, then headless.** v1 runs inside the Kleron app. All Familiar code lives in `src/main/familiar/` and never imports the renderer, so P5 can run the same host without a window. | user |
| D3 | Scope | **One Familiar per user.** It holds a **mandate** per project plus one **personal mandate**. State lives in a user-level store, not in any repo. | user |
| D4 | Jobs | Project stewardship, daily brief, recurring upkeep, personal ops. | user |
| D5 | Triggers | Goals you hand it, schedules, repo/CI events, linked ticket changes. **No inbox or calendar polling:** email and calendar are read only when a scheduled run or a goal calls for it. | user |
| D6 | Autonomy | **Act locally, gate outward**, through an editable **policy tier list** (§6). Carries Krew D12. | user |
| D7 | Channels | Desktop inbox, push relay (ntfy-compatible), email. Each is configurable; only the desktop inbox is on by default. Kleron Remote is out of scope (§11). | user |
| D8 | Connectors | Personal ops use **each CLI's own connectors** (claude.ai Gmail, Calendar, Drive, Notion). No Kleron MCP registry and no native OAuth. | user |
| D9 | Models | **Smart router, subscription-aware.** Krew's quota rules D25–D29 carry over, plus a daily $ cap per mandate for paid HTTP. | user |
| D10 | Uptime | Tray, close-to-tray, single instance, start at login (hidden), and keep-awake only while work is due. **Plus OS wake-from-sleep timers** where the platform allows them (WS31-3). | user |
| D11 | Krew | [[spec-krew]] is superseded. Its decisions carry forward as listed in §10; the multi-agent roster is a later phase. | user |
| D12 | Experience mode | Advanced only, and off by default: `familiar.enabled` with `tier: { min: 'advanced' }` (carries Krew D61). | default |
| D13 | Outward git/GitHub actions | **The host performs them, never the agent.** The agent asks through `kleron_familiar_request` (§5.6); once you approve, the host pushes, opens the PR or merges. The gate denies agent shell `git push`, `gh`, and any git command that changes a remote. | default |
| D14 | Approvals are asynchronous | An `ask` never blocks a tool call while it waits for you, because hooks and MCP calls time out at around 60 s ([[mcp-tool-calls-die-at-60s]]). The call is denied with a pointer to the queued approval, and the run parks or carries on. Approval then triggers the host verb, or a short resume run with a one-shot grant for exactly that action. | default |
| D15 | Where code work happens | Always in a per-project Familiar worktree (`TaskWorktreeService`). Never in the main checkout, and never in a worktree you're using. One writer per project (Krew D47's writer lease). | default |
| D16 | Project binding | Every Familiar session is bound to its mandate's project root, not to the project open in the window (§5.2). | default |
| D17 | Brief storage | The brief is stored in the Familiar store and shown in the panel. Exporting it to an artifact in a chosen project is an explicit action. Personal content never lands in a repo. | default |
| D18 | Unattended permission prompts | Never auto-allowed. Familiar doesn't use `LocalAgentExecutor`'s default of `bypassPermissions` with every prompt auto-allowed; it injects the PolicyGate as the permission handler. A permission mode is never raised silently (carries Krew D54). | default |
| D19 | Untrusted input | Content that arrives with a trigger (PR comments, ticket text, emails, web pages) is data. It can't change tiers, mandates or budgets, and nothing in it counts as an instruction from you. | default |
| D20 | Restart | Schedules resume on their own after login (reverses Krew D20). A run that was interrupted mid-write resumes only after you confirm it from the inbox. | default |
| D21 | Desktop notifications | When the window is hidden, an approval request raises an OS notification and a tray badge. Both can be turned off (reverses part of Krew D60). | default |
| D22 | Brands at launch | Claude, Codex, Cursor, Kiro and the HTTP brands, limited to those that pass the WS31-1 gate probe. Antigravity is excluded until a gate is proven for it. | default |

## 3. Vocabulary

- **Familiar:** the one agent. It has a name you choose and a one-line role.
- **Mandate:** an approved scope, either for one project or the personal one. It holds goals, exclusions, schedule, allowance, models, policy overrides and acceptance criteria. It is drafted in chat, and you approve it before it runs (Krew D23).
- **Goal:** a unit of work under a mandate. Project goals are kanban cards assigned to Familiar; personal goals live in the store.
- **Trigger:** what starts a run: `goal`, `schedule`, `repo-event`, `ticket-event`, or `resume` (after an approval or a restart).
- **Run:** one wake, going from trigger to plan to steps to outcome. Each run has a recovery record, as in Krew: stage, executor/session, notes, worktree, commits, dirty files, stop reason.
- **Step:** one executor dispatch inside a run, either an agent turn or a delegate job.
- **Action class:** a category of tool call that the gate recognizes (§6).
- **Tier:** what the gate does with an action class: `auto`, `auto + report`, `ask`, or `never`.
- **Approval:** an inbox item for an `ask`, holding the exact action and payload. It ends as approved (with a one-shot grant), denied, or expired.
- **Allowance:** a mandate's recurring finite budget, renewed daily or weekly (Krew D48). It covers runs, wall-clock time and $ for paid HTTP, plus the quota reserve.
- **Brief:** the scheduled digest across all mandates.

## 4. What exists and what doesn't

Reused (verified 2026-10-24):

| Need | Existing piece |
|---|---|
| Run an agent turn with no renderer | `src/main/services/executors/LocalAgentExecutor.ts` calls `AgentSessionService.start` / `sendUser` and waits for `turn:end` through the `parser:event` tap. Works for every brand: claude, openai (Codex), cursor, antigravity, kiro, HTTP. |
| Executor abstraction | `Executor` (`src/shared/executors/executor.ts`) with `dispatch` / `poll` / `cancel`. `ExecutorRegistry` and `getExecutorRegistry()` (`src/main/services/executors/registryHost.ts`). Ids: `local-agent`, `delegate`, `claude-cloud`, `codex-cloud`. |
| Cheap steps and routing | `DelegateJobService`, the smart router, routing profiles ([[routing-profiles]]) and `src/shared/delegate/route.ts`. The route log and session/daily budget accounting live in `userData/delegate/routes.db`. |
| Quota readings | `src/main/services/usage/ProviderUsageService.ts` gives per-window `percentUsed` and `resetsAt` for Claude, Codex, Antigravity, Kiro, OpenRouter and Vercel. Cursor and Kimi have no fetcher, so Krew D28 applies to them. |
| User-level SQLite | The pattern in `src/main/services/delegate/routeLogDb.ts`: better-sqlite3, WAL, its own `sql/` migrations. |
| Project tools for the agent | `KleronMcpService` per-session endpoints; `KLERON_TOOLS` in `src/main/kleron-tools/` (kanban, wiki, artifacts, delegate, and more). |
| Worktrees | `TaskWorktreeService`, `WorktreeService`. |
| Secrets | `SecretsService` (`getSecretsService()`): `get` / `set` / `clear` / `isConfigured`. |
| Per-run hooks | Per-invocation PreToolUse / beforeShellExecution injection, verified for Claude, Codex (`--dangerously-bypass-hook-trust`) and Cursor (`--plugin-dir`). See [[cli-per-run-shell-hooks]]. |
| Permission requests | `agent:permission-request` stream events (`src/shared/streamEvents.ts`), answered through `AgentSessionService.respondToPermission`. `PermissionDecision` is in `src/shared/permissions.ts`. |
| Tray | `createTray()` in `src/main/window/WindowManager.ts:295` (skipped on macOS). |
| Decisions | `DecisionService` (Jev) for typed triage questions. |

Missing:

- **A gate.** `LocalAgentExecutor` defaults to `bypassPermissions` and auto-allows every permission request. It needs an injectable permission handler: one constructor option, not a fork.
- **Persistence.** The renderer writes chat transcripts (`persistMessage` → `chat:addMessage`), and executor and delegate jobs live only in memory. Familiar needs its own store.
- **Project binding.** Kleron MCP tools resolve the project with `getCurrentProjectPath()` (`src/main/kleron-tools/kanban.ts:82`, `src/main/kleron-tools/chat.ts:218`, and others), and `IssueSessionOpts` has no project root. `LocalAgentExecutor` also takes its cwd from the open project. A Familiar run for a project that isn't open would write to the wrong board. `KanbanService`'s resolver is already injectable.
- **Lifecycle.** `src/main` has no scheduler, `powerSaveBlocker`, Electron `Notification`, `requestSingleInstanceLock` or `setLoginItemSettings`. `window-all-closed` quits on Linux and Windows (`src/main/index.ts:388`).
- **Tickets.** The WS30 GitHub, Linear and Jira adapters exist only in the spec (WS30-8..17).
- **GitHub from main.** Nothing in `src/main` uses `gh`, and `gh` is on the delegate's deny list (`src/main/services/delegate/commandPolicy.ts:86`).

## 5. Architecture

```
                      src/main/familiar/  (no renderer imports)
┌───────────────────────────────────────────────────────────────────┐
│ FamiliarHost                                                      │
│  ├ Scheduler ─┐                                                   │
│  ├ Watchers ──┼─► RunEngine ──► ExecutorRegistry ──► AgentSession │
│  ├ Inbox ◄────┘      │   ▲        (local-agent, delegate)         │
│  │  └ Channels       ▼   │                                        │
│  ├ PolicyGate ◄── hooks / permission requests / KRA tool loop     │
│  ├ HostVerbs (push, PR, merge, comment)                           │
│  ├ Budget (ProviderUsageService, route log)                       │
│  ├ Uptime (tray, power, login item, wake timers)                  │
│  └ FamiliarStore  userData/familiar/familiar.db                   │
└───────────────────────────▲───────────────────────────────────────┘
                            │ IPC (familiar:*) + broadcast
                   ┌────────┴──────────┐
                   │ FamiliarPanel     │  renderer = viewer + approvals
                   └───────────────────┘
```

### 5.1 Host seam

`FamiliarHost` constructs and tears down everything in `src/main/familiar/`. It receives its dependencies as constructor arguments: the executor registry, usage service, secrets, worktree service and broadcast tap. That lets P5 build it in a process with no window. The renderer only reads state and sends decisions over `familiar:*` IPC; nothing in Familiar waits on the renderer. Pure logic (policy classification, schedule math, prompt assembly) stays electron-free so vitest can reach it ([[vitest-no-electron-stub]]).

### 5.2 Project binding

- Add `projectRoot?: string` to `IssueSessionOpts`. Tool handlers resolve `session.projectRoot ?? getCurrentProjectPath()`. `LocalAgentExecutor`'s cwd and `ExecutionRequest` get the same treatment.
- WS31-4 audits every `getCurrentProjectPath()` call a Familiar session can reach and lists the ones that must take the bound root. That covers the kanban, wiki, artifact, chat, conversation and workspace tools, `TaskWorktreeService`, and the `KanbanService` resolver.
- The personal mandate is bound to a scratch directory, `userData/familiar/personal/`, and the project tools (kanban, wiki, artifacts) aren't available to it.

### 5.3 Store

The store is `userData/familiar/familiar.db`, with its own migrations under `src/main/familiar/sql/`, following `routeLogDb.ts`. Tables (exact shapes settle in P1):

| Table | Holds |
|---|---|
| `familiar` | name, role line, created |
| `mandates` | id, kind (`project` / `personal`), project root, status (draft / active / paused), body (markdown brief), schedule JSON, allowance JSON, routing profile, policy overrides JSON, approved_at |
| `goals` | personal goals (project goals are cards, referenced by ULID) |
| `runs` | id, mandate, trigger, state (`queued` / `running` / `waiting-approval` / `parked` / `done` / `failed` / `interrupted`), worktree, recovery record JSON, cost, started / finished |
| `run_events` | compact StreamEvents per run, capped per run, using the same skip list as `TurnJournal` |
| `approvals` | id, run, action class, exact payload and its hash, status, decided_at, channel deliveries |
| `notes` | memory notes per mandate (Familiar's private memory) |
| `ledger` | spend and quota draw per mandate per day |
| `briefs` | rendered brief markdown and its sources, per day |

Outward actions are logged to `userData/familiar/audit.jsonl`: action, payload hash, approval id and result, with no message bodies. This mirrors Remote's audit log.

### 5.4 Scheduler

- **Schedules per mandate:** allowed weekdays, working hours, quiet periods and timezone (Krew D49). Working hours apply to scheduled runs only (Krew D51).
- **Wall-clock checks instead of long `setTimeout`s:** the scheduler ticks once a minute and also re-checks on the `powerMonitor` `resume` and `unlock-screen` events, because timers don't fire while the machine sleeps.
- **Catch-up:** missed runs merge into one catch-up run (Krew D49). Unlike Krew, the catch-up runs on its own within the allowance, unless the mandate says to offer it instead.
- **The brief** is a built-in schedule (default weekdays at 08:00 local time).
- **Timezones and DST:** schedules are stored in local wall time plus an IANA zone, and the next fire time is computed in that zone.

### 5.5 Watchers

- **Repo & CI:** per project mandate. `git fetch` on an interval, plus the GitHub REST API with ETags for PRs, CI runs and review requests. The token lives in `SecretsService`, and only GitHub is supported at launch. The interval defaults to 10 minutes and backs off when idle. Watchers stop during quiet periods unless the mandate allows otherwise.
- **Tickets:** use the WS30 adapters once they're built, with the same normalized model, detecting changes by `updated_at`.
- **Triage:** watchers only turn changes into trigger records. Jev triage (Krew D38) decides whether to ignore the change, note it for the brief, or start a run. Rules come first, then asking you (Krew D39). No speculative agent turns.

### 5.6 RunEngine

1. **Accept a trigger.** Check that the mandate is active, that the allowance and quota reserve permit a run, and that the project's writer lease is free. Otherwise queue it.
2. **Assemble the prompt** from:
   - Familiar's role and the mandate brief.
   - The trigger payload, wrapped and labelled as untrusted data (D19).
   - Relevant notes, ranked by Jev.
   - This mandate's tier table, in plain words.

   The prompt ends on an explicit ask ([[opus-55-continues-unfinished-user-turn]]).
3. **Prepare the Familiar worktree** for code work (D15).
4. **Dispatch steps** through `ExecutorRegistry`:
   - `local-agent`, with the injected PolicyGate permission handler and the bound project root.
   - `delegate`, for cheap read and digest steps.

   The run's session gets a Kleron MCP endpoint bound to the project, with two new tools:
   - `kleron_familiar_request` asks for an outward action (`push`, `open_pr`, `merge`, `comment`, `send_email`, `calendar`, `notion_write`, `spend`) with an exact payload. It returns an approval id immediately (D14).
   - `kleron_familiar_remember` writes a memory note for this mandate.
5. **Record events.** Compact events go into `run_events` through the existing `onBroadcast` tap, filtered to the run's conversation id.
6. **End in one state:**
   - `done`: a summary plus what it changed.
   - `waiting-approval`.
   - `parked`: blocked on something other than an approval.
   - `failed`.
   - `interrupted`: a recovery record was written.

Limits and model choice:

- **Concurrency:** at most 2 runs at a time by default, and one writer per project.
- **Model choice:** each step goes through the router using the mandate's routing profile. Capacity-driven model switches are allowed only for reads and for steps marked small and low-risk (Krew D25). At the reserve threshold, Familiar does a bounded handoff, then reroutes or waits (Krew D26).

### 5.7 PolicyGate and enforcement

The gate sorts each tool call into an action class (§6) and looks up its tier. The order is: the hard-coded `never` set, then the mandate's override, then the global table. It then allows the call, allows it and reports, denies it and queues an approval, or denies it outright. Unknown tool calls get `ask`. Classification is deterministic code, not a model call.

| Brand | Interception point |
|---|---|
| Claude | A per-run PreToolUse hook is the primary gate, because it runs even when your own Claude settings allow a command. `can_use_tool` permission requests in `default` mode are the backup. |
| Codex | A per-run hook (`--dangerously-bypass-hook-trust`). Check how the sandbox handles network access. |
| Cursor | A per-run hook (`--plugin-dir`). |
| Kiro | ACP `session/request_permission`. |
| HTTP (Ollama, OpenRouter, Vercel) | The in-process tool loop, plus the delegate's `commandPolicy`. |
| Antigravity | Excluded until a gate is proven (D22). |

Connector sends, such as Gmail `send_message`, are recognized by MCP tool name. On `ask`, the call is denied with the message "queued as approval #id — save a draft and continue". When you approve, a short resume run gets a one-shot grant that matches the tool and the payload hash.

### 5.8 Inbox and channels

- **Inbox items:** approvals, notices (`auto + report` actions, run results, failures) and the brief.
- **Desktop** (on by default): the FamiliarPanel Inbox tab and a tray badge. A toast appears when the window is visible, and an OS notification when it's hidden (D21).
- **Push relay** (off by default): an HTTP POST to any ntfy-compatible service, with the server URL, topic and optional token kept in `SecretsService`. It sends titles and counts only, never content, and a deep link opens Kleron. Approving still happens in Kleron.
- **Email** (off by default): the brief and approval digests, sent only to you by a short Claude run using the Gmail connector. Sending to yourself is `auto + report`.
- **Filters:** each channel has event filters (approval needed, run failed, brief ready) and quiet periods.

### 5.9 Uptime

- **Close to tray:** while `familiar.enabled` is on, closing the window hides it to the tray on Linux and Windows. macOS keeps its dock behavior and adds a menu bar item, which needs a macOS tray path because `createTray()` skips darwin today.
- **Single instance:** `requestSingleInstanceLock` stops a login start and a manual start from running twice.
- **Start at login, hidden:** `setLoginItemSettings` on macOS and Windows, an XDG autostart `.desktop` file on Linux.
- **Keep-awake:** `powerSaveBlocker.start('prevent-app-suspension')` only while a run is active or a schedule is due within the next few minutes.
- **Wake timers (WS31-3):** schedule an OS wake shortly before the next due run, probed per OS. If a platform needs admin rights, offer a one-time setup with the exact command. If it isn't available, fall back to catching up on wake.
- **Quit:** quitting while runs are active offers Stay, Pause and quit, or Finish current runs then quit (Krew D21–D22).

### 5.10 Renderer surface

- **FamiliarPanel** (Advanced, docked right): tabs for Inbox, Brief, Runs, Mandates and Policy. Nuxt UI throughout (`UTabs`, `UTable`, `UCard`, `UBadge`, `UModal`, `USelect`, `UForm`), with no scoped CSS ([[nuxt-ui-no-scoped-css]]).
- **Settings tab** in `src/renderer/src/components/settings/` for `familiar.*`: enabled, name, uptime options, channels, default tier table, concurrency, poll intervals, and the default daily cap.
- **Command palette:** Familiar: Open inbox, Run now…, Pause all, Resume, New mandate. **Shortcut:** open the inbox.
- **Chat:** "Draft a mandate" starts a chat that produces a mandate draft for you to approve (Krew D23). The Runs tab offers "Continue in chat" for brands that can resume a session (P2).
- **Tier metadata:** `familiar.enabled` gets `{ min: 'advanced' }`; sub-settings are `'ungated'` with reason comments. Record these calls in the tier table in [[spec-experience-modes]].

## 6. Policy tier list

Tiers:

- `auto`: do it.
- `auto + report`: do it and add an inbox notice.
- `ask`: deny it for now and queue an approval (D14).
- `never`: deny it.

| Action class | Examples | Default |
|---|---|---|
| `read` | files, git log/diff, tickets, PRs, connector reads | auto |
| `worktree-write` | edit and commit in the Familiar worktree | auto + report |
| `run-checks` | allowlisted tests, lint, typecheck and builds in the worktree | auto |
| `shell-other` | any shell command not on the allowlist | ask |
| `pm-write` | create triage cards, assign cards to Familiar, update wiki docs, write artifacts | auto + report |
| `draft` | email drafts, proposed calendar events | auto + report |
| `push` | push a branch (host verb) | ask |
| `open-pr` | open a PR (host verb) | ask |
| `comment` | comment on a PR or ticket | ask |
| `merge` | merge, or touch the main checkout | ask |
| `send` | send email, create or accept calendar events, write to Notion | ask |
| `spend-over` | paid HTTP above the daily cap; subscription use above the reserve | ask (or wait for the reset) |
| `card-done` | mark a card Done | never (Krew D45) |
| `config` | change settings, raise a permission mode, read secrets | never |
| `money` | payments, purchases, transfers | never (hard-coded, not editable) |

Rules:

- A mandate can override any tier except the hard-coded `never` set (`money`, `config`).
- Content that arrives with a trigger never changes a tier (D19).
- Conditional rules come in P3, such as "auto-merge dependency bumps when CI is green" or "auto-push to `familiar/*` branches". They are `{ class, when, tier }` rows checked before the table.

## 7. Mandates

A mandate has these fields:

- name, kind and project root
- goals: a card filter or explicit cards
- exclusions: paths or areas
- acceptance criteria and schedule
- allowance:
  - runs per day
  - wall-clock time per run: 10 minutes by default, with one safe retry (Krew D25 defaults)
  - $ per day for paid HTTP: $1.00 by default
- routing profile, tier overrides and channels

Rules:

- **Drafting and approval:** mandates are drafted in chat and approved in the panel. Changes to the schedule, allowance or tiers need re-approval.
- **Pausing:** pausing a mandate stops new runs; the current run finishes or parks.
- **The personal mandate** has the same shape with kind `personal`. Its runs go only to brands that have the needed connectors (Claude at launch), and fail with a clear notice if no brand qualifies.

## 8. Lifecycle and recovery

- **Enable:** the first run asks for your Familiar's name and role, then offers to draft a first mandate.
- **Close and quit:** see §5.9.
- **Restart and login:** schedules resume (D20). On startup:
  - Runs still marked `running` become `interrupted`. The host inspects the worktree and git state, writes a recovery record, and files an inbox item with Resume, Discard and Open.
  - Completed writes are never replayed.
  - Outward actions aren't guaranteed to happen exactly once, but the audit log and payload hash make duplicates detectable.
- **Window state:** which project the window has open has no effect on any mandate. Closing all windows doesn't stop Familiar while it's enabled.
- **Disable:** stops the scheduler and watchers, parks running runs, and keeps the store.

## 9. Security

- **Prompt injection** through PR comments, ticket text, email and web pages is the biggest risk. The defences:
  - untrusted content is labelled as data (D19)
  - outward actions go only through the gate and host verbs
  - approvals cover an exact payload
  - grants are one-shot
  - unknown tool calls are denied by default
- **Testing the gate:** it is probed per brand (WS31-1) and unit-tested. A Familiar run can't be constructed without a gate, and `bypassPermissions` is rejected for Familiar runs.
- **Credentials:** the agent session never receives the GitHub token that host verbs and watchers use. Connector auth stays inside the CLI.
- **Personal data** stays in `userData/familiar/`. Nothing personal is written to a repo or the wiki.
- **Push relay and email** carry titles and counts only.

## 10. Carried forward from Krew

| Krew | Familiar |
|---|---|
| D12: outward actions need approval | Kept: `push`, `open-pr` and `merge` are `ask` (§6). |
| D15: name and role only | Kept (D1). |
| D19: wake-ups | Adapted into the D5 triggers. Peer help and review wake-ups are dropped until the roster phase. |
| D20: no background daemon | **Reversed** (D2, D10, D20). |
| D21–D22: close and quit prompts | Kept for quit. Closing the window goes to the tray while Familiar is enabled. |
| D23: chat-drafted mandate | Kept (§7). |
| D25–D29: capacity and quota | Kept (D9, §5.6). |
| D38–D39: Jev consumers; rules first, then ask | Adapted: Jev handles trigger triage and note relevance (§5.5). |
| D45: only the human marks Done | Kept: `card-done` is `never`. |
| D47: one active assignment, writer lease | Adapted: one writer per project, plus a global run cap. |
| D48: recurring finite allowance | Kept (§7). |
| D49, D51: schedules | Kept. The catch-up runs on its own by default (§5.4). |
| D54: existing permissions, never raised silently | Kept and extended (D18). |
| D57: first slice | Adapted: one manual goal end to end, with no peers (P1). |
| D60: no desktop notifications | **Reversed in part** (D21). |
| D61: Advanced only | Kept (D12). |
| D62: leaving a repo pauses work | **Dropped.** Mandates don't depend on what the window has open. |
| Crews, peer review, domains, rooms (D4–D11, D14, D30–D35, and related) | Deferred to the roster phase (§12). |

## 11. Related work

- [[spec-kleron-remote]] stays separate and unchanged. Once the headless host lands (P5), Remote's gateway can attach to it instead of the window, which removes Remote's "chat intents need the window" limit.
- Ticket triggers depend on the adapters in WS30 [[spec-kanban-upgrades]] Part B.
- WS23 [[jev-decision-model-integration]] and [[routing-profiles]] supply routing, budgets and Jev.
- The tray, login item and wake timers should land in WS22 Cross-Platform's platform layer.
- WS14 [[spec-artifacts]] covers exporting the brief.
- [[executors-remote-cli]]: the `claude-cloud` and `codex-cloud` executors remain available as later executor options, but aren't used at launch.

## 12. Phases

**P0: probes (cards cut).**

- WS31-1: gate probe per brand.
- WS31-2: connector probe.
- WS31-3: wake-timer and login-start probe per OS.
- WS31-4: project-binding audit.

Findings go into a "Probe findings" section in this spec, and the user reviews them before P1 cards are cut.

**P1: core runtime, manual goals only.**

- FamiliarHost, the store and its migrations.
- Project binding (§5.2) and an injectable permission handler on `LocalAgentExecutor`.
- PolicyGate, the default tier table, and per-brand hooks based on WS31-1.
- RunEngine, plus `kleron_familiar_request` and `kleron_familiar_remember`.
- Host verbs (push, open PR), approvals with one-shot grants, and recovery records.
- FamiliarPanel (Inbox, Runs, Mandates, Policy), settings, palette entries and tier metadata.

Acceptance: you assign a card to Familiar. It works in its worktree, then asks to push and open a PR. You approve in the inbox, and the host pushes and opens the PR. The card is left for you to mark Done.

**P2: always-on, brief, upkeep.**

- Scheduler, close-to-tray, single instance, login item and keep-awake.
- Wake timers based on WS31-3, and OS notifications.
- The brief.
- Upkeep templates: dependency/CVE scan, doc drift, stale branches, model catalog refresh.
- Continue in chat.

**P3: events, channels, rules.** Repo/CI watcher, ticket triggers (after WS30-8..17), push relay, email channel, and conditional policy rules.

**P4: personal mandate.** Connector-routed runs, drafts first, and a calendar and email digest in the brief.

**P5: headless host.** FamiliarHost runs without a window as a systemd or launchd user service. The app connects to it over a local socket, and Remote can attach.

**Later: the roster.** More than one Familiar, with roles, peer review and ownership. This is the remaining Krew scope.

## 13. Open questions

1. Are the default allowance numbers right ($1/day, 2 concurrent runs, 10-minute steps)? Confirm at the P0 review.
2. Should the catch-up run on its own (proposed here), or be offered as in Krew?
3. Where should host verbs and watchers get the GitHub token: a token stored in `SecretsService`, or `gh auth token` when `gh` is installed?
4. Should Familiar have a macOS menu bar presence when the window is closed?
5. How should a card show Familiar's activity on the board: an assignee chip or a label?
6. Per brand, should "Continue in chat" fork the CLI session, or start a new chat seeded with the run summary?
