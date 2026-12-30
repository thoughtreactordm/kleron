---
title: 'Spec: Familiar (an always-on agent on your own machine)'
created: '2026-10-24T15:33:41.304Z'
updated: '2026-12-29T02:26:24.945Z'
---
# Spec: Familiar (an always-on agent on your own machine)

**Historical scope.** The October D2 amendment and dropped P5 record the original in-app design. [[spec-familiar-squad]] R15 and [[charter-kleron-cloud]] §§2–3 reopen headless execution in the shared runtime. The owner can opt into background work independently of Remote and Sync. Use those documents for future lifecycle decisions.

Workstream: **WS31 Familiar**. Supersedes [[spec-krew]]. Target version: **0.27.0**, on the integration branch `0-27-0/integration`.

Status: **core runtime doc, revised 2026-10-30.** The scope was settled on 2026-10-24 and P0 was reviewed on 2026-10-25. On 2026-10-30 a direction review reconciled this doc with what was built since. Read it with its companions:

| Doc | Owns |
|---|---|
| this doc | the runtime: host seam, project binding, store, scheduler, RunEngine, PolicyGate and grants, uptime, recovery, security, probe findings |
| [[spec-familiar-sidekick]] | **the product direction**: Familiar as a general-purpose sidekick, requests and threads, project access + directives, filing, attachments, chat ↔ Familiar |
| [[spec-familiar-summary]] | the feed, live timeline, Tell Familiar…, steering, proposals |
| [[spec-familiar-chains]] | Familiar owning a workstream serially |
| [[spec-familiar-avatar]] | Familiar's face and voice |
| [[spec-familiar-p3]] | requests from everywhere: schedules, events, push relay, more brands |

**Reading §5–§11.** Much of the as-built text below predates P2.7 and says "mandate". Since P2.7 a mandate is two things: a **project access** (the ceiling: approval, allowance, outward tiers, default agent, routing profile, checks, channels) and the **directive** a run works under (scope: purpose, body, match rules, narrowing overrides, schedule). WS31-63 renames the code. Where a section below disagrees with a companion doc, the companion wins; the conflicts found on 2026-10-30 are amended in place, marked *Amended 2026-10-30*.

## 1. Premise

Claude Duet (2026-10-21), Meta Muse (2026-09-08) and xAI Grok Bot (beta, 2026-08) are the same product shape. Each is an agent with its own cloud computer. It keeps working when your devices are off, tracks long-running goals, and checks back when something changes or needs approval. Duet also sends a daily briefing. Each runs one vendor's model in that vendor's cloud.

Familiar is that shape built the Kleron way:

- **Your machine is the agent's computer.** It runs in Kleron on hardware you own. There is no Kleron cloud service (golden rule 3).
- **Bring your own models.** Each step is routed across the CLI agents (Claude, Codex, Cursor), ACP (Kiro) and HTTP providers (Ollama, OpenRouter, Vercel). It keeps a reserve on the subscriptions you pay for and prefers local models for cheap steps.
- **Legible by default.** Goals are cards, project knowledge is the wiki, reports are artifacts, code changes live in worktrees, and approvals sit in an inbox. Every run is recorded and can be inspected.
- **Enforced, not just requested.** What it may do without asking is a policy table, enforced at the point where tool calls happen rather than written into the prompt.

~~It is Kleron's agent, not a general life assistant. Stewardship of your projects comes first.~~ *Amended 2026-10-29 ([[spec-familiar-sidekick]] SK1):* Familiar is Kleron's **sidekick**. It does almost anything you can do in Kleron (one-off tasks, research, plans, cutting cards, delegate orchestration, owning a workstream, upkeep and the brief) out of sight, and reports through the feed as readable results with the transcript one click away. Chats stay the place for deep back-and-forth, and the two hand work to each other. Personal ops ride on the connectors your CLIs already have.

Alternatives considered:

| Option | Why not |
|---|---|
| Integrate a vendor agent (Duet, Grok Bot) | Locked to one vendor's model and cloud, and it can't see Kleron's board, wiki, worktrees or other brands. |
| Hosted Kleron agent service | Puts a cloud service in the core shell, against golden rule 3. |
| Build Krew's multi-agent crew first | Builds peer review, ownership and crews before a single agent can run unattended reliably. *2026-10-30:* the roster is dropped, not deferred; one Familiar works serially with cheap delegates ([[spec-familiar-chains]]). |
| Background `claude --bg` sessions per task | Claude-only. Rows auto-clean about 5 minutes after exit, and `blocked` maps to `running` forever ([[executors-remote-cli]]). Usable as an executor, not as the host. |
| **Familiar: one user-level agent, main-process runtime, in-app first** | **Chosen.** |

## 2. Locked decisions

Source column: "user" means the user chose it on 2026-10-24. "user (P0 review)" means it was proposed as a default and then confirmed or revised by the user at the P0 review on 2026-10-25.

| # | Decision | Choice | Source |
|---|---|---|---|
| D1 | Name | The feature is **Familiar**. You name your own Familiar at setup. It gets a name and a role only, no persona (carries Krew D15). The name Krew is retired because AWS ships an AI product called Krew. *Amended 2026-10-30 ([[spec-familiar-avatar]] A10):* "no persona" no longer holds. Familiar has a chosen animal face and speaks in the first person in the feed, reacting to what you tell it. It is never gendered. | user |
| D2 | Host | **In-app first, then headless.** v1 runs inside the Kleron app. All Familiar code lives in `src/main/familiar/` and never imports the renderer, so P5 can run the same host without a window. *Amended 2026-10-30:* the headless host (P5) is dropped; Sidekick's surfaces (pins, chat hand-offs, drag-in) are tied to the window. The renderer-free rule stays, because it keeps the runtime testable and its state in main. | user |
| D3 | Scope | **One Familiar per user.** It holds a **mandate** per project plus one **personal mandate**. State lives in a user-level store, not in any repo. *Amended 2026-10-29 ([[spec-familiar-sidekick]] SK5, SK6):* the mandate is split into one **project access** per project (the approved ceiling) plus the personal access, and many live **directives** under each (scope, which can only narrow the ceiling). Every run carries a `directiveId`. | user |
| D4 | Jobs | Project stewardship, daily brief, recurring upkeep, personal ops. *Amended 2026-10-29 (SK1):* plus one-off tasks, research, plans, card cutting, delegate orchestration and owning workstreams. | user |
| D5 | Triggers | Goals you hand it, schedules, repo/CI events, linked ticket changes. **No inbox or calendar polling:** email and calendar are read only when a scheduled run or a goal calls for it. *Amended 2026-10-30 ([[spec-familiar-p3]] P1):* every source (the Tell bar, UI hand-offs, chats, schedules, events) opens a **request**, and runs start under requests. P3's first events are CI failures on Familiar's PRs, board triggers, new GitHub issues and PRs, and new releases or tags. Linked ticket changes wait for WS30. | user |
| D6 | Autonomy | **Act locally, gate outward**, through an editable **policy tier list** (§6). Carries Krew D12. | user |
| D7 | Channels | Desktop inbox, push relay (ntfy-compatible), email. Each is configurable; only the desktop inbox is on by default. Kleron Remote is out of scope (§11). *Amended 2026-10-30:* the desktop feed plus the ntfy push relay ([[spec-familiar-p3]] P9). Email is dropped. | user |
| D8 | Connectors | Personal ops use **each CLI's own connectors** (claude.ai Gmail, Calendar, Drive, Notion). No Kleron MCP registry and no native OAuth. | user |
| D9 | Models | **Smart router, subscription-aware.** Krew's quota rules D25–D29 carry over, plus a daily $ cap per mandate for paid HTTP. **Claude billing per mandate** (decided 2026-10-27, WS31-25): Familiar stays on the Claude Code CLI, and each mandate picks what its Claude runs bill: the subscription, API credits (an Anthropic API key from a Claude Console org), or the subscription then credits once a quota window passes the reserve. New mandates default to subscription-then-credits; older ones read as subscription. Only Familiar runs get the key, never chats. API-billed runs answer to the daily $ cap. **Model per mandate** (decided 2026-10-27, WS31-26): a mandate picks the agent and effort its runs use, and an upkeep job can override it, since Opus is more than most work outside codegen and deep research needs. Ids are brand-neutral `<brand>:<model>`, but only brands that have passed a full live Familiar run are offered (Claude so far). Changing either needs re-approval. **Routing per mandate** (decided 2026-10-27, WS31-27): the mandate's routing profile governs its runs two ways. Its delegate calls are pinned to that profile by the host, not the prompt: an omitted `profile` uses it, and another profile, or a `model` off its ladder, is refused, so spend stays on the approved ladder. And the agent picker's "Route through the profile" lets the same router pick each run's model from a hint for the run kind, taking only verified brands that call tools, with the local tier off unless the profile opts in. With nothing usable it falls back to the mandate's fixed agent or the Claude default and says why. A run that fails having only read may escalate once to the next model up; one that wrote never does. | user |
| D10 | Uptime | Tray, close-to-tray, single instance and start at login (hidden). **Keep-awake instead of wake timers** (decided 2026-10-25 after WS31-3): while Familiar is on and the machine is plugged in, block idle sleep. On battery, hold it only while a run is active or due within minutes. A sleep the user asks for (lid, Sleep menu) is respected, and missed runs catch up on `resume`. OS wake timers are deferred. | user |
| D11 | Krew | [[spec-krew]] is superseded. Its decisions carry forward as listed in §10; the multi-agent roster is a later phase. | user |
| D12 | Experience mode | Advanced only, and off by default: `familiar.enabled` with `tier: { min: 'advanced' }` (carries Krew D61). | user (P0 review) |
| D13 | Outward git/GitHub actions | **The agent performs them, but only under a one-shot grant you approved** (revised at the P0 review; the draft had the host do them). The agent asks through `kleron_familiar_request` (§5.6). Once you approve, it runs the command itself. The grant names the action, the branch or PR number, and the remote, and it passes **once**. Without a grant, the gate denies `git push`, `gh pr create`, `gh pr merge` and any other git command that changes a remote. Even with one, it denies force flags (`-f`, `--force`, `--force-with-lease`), `--delete`, `--mirror`, `--all`, pushes to other refs, and `gh pr merge --admin`. Merge uses the same grant model. Read-only `gh` falls under `read`. | user (P0 review) |
| D14 | Approvals are asynchronous | An `ask` never blocks a tool call while it waits for you, because MCP calls die at 60 s ([[mcp-tool-calls-die-at-60s]]) and a hook that times out fails open (§14.1). The call is denied with a pointer to the queued approval, and the run parks or carries on. Approval resumes the run, or starts a short resume run, holding a one-shot grant for exactly that action (D13). | user (P0 review) |
| D15 | Where code work happens | Always in a per-project Familiar worktree (`TaskWorktreeService`), reused across runs with a fresh branch per card. Never in the main checkout, and never in a worktree you're using. One writer per project (Krew D47's writer lease). *Amended 2026-10-29 (sidekick §4.5):* a run that only touches the board or wiki (`kleron_familiar_start({ worktree: false })`) runs without a worktree, since those tools write through the bound project's services. Code work still always uses the worktree. | user (P0 review) |
| D16 | Project binding | Every Familiar session is bound to its mandate's project, not to the project open in the window. It carries two roots: `projectRoot` (the PM root) and `cwd` (its worktree). Bound sessions use explicit per-project service instances; AsyncLocalStorage is rejected. A run never claims a project, and it parks if another live instance holds one (§5.2, §14.4). *Amended 2026-10-30 (sidekick open question 3):* a request with no project in scope binds to the **active repo's** project access at the moment it opens, matching the terminal and Preview, and stays bound to it even if you switch repos later. The binding is per request, so D16 still holds. | user (P0 review) |
| D17 | Brief storage | The brief is stored in the Familiar store and shown in the panel. Exporting it to an artifact in a chosen project is an explicit action. Personal content never lands in a repo. | user (P0 review) |
| D18 | Unattended permission prompts | Never auto-allowed. Familiar doesn't use `LocalAgentExecutor`'s default of `bypassPermissions` with every prompt auto-allowed; it injects the PolicyGate as the permission handler. A permission mode is never raised silently (carries Krew D54). | user (P0 review) |
| D19 | Untrusted input | Content that arrives with a trigger (PR comments, ticket text, emails, web pages) is data. It can't change tiers, mandates or budgets, and nothing in it counts as an instruction from you. It reaches the model fenced in a labelled untrusted block. Enforcement is the gate, which never reads it. There is no Jev screen: Jev is a model too, so it can be injected, and it can be unavailable. *Amended 2026-10-30 (sidekick SK7, §4.4):* filing a request picks its directive, and so its tiers. Requests **you** start (Tell, UI hand-offs, pins) are trusted and file freely. Requests from **chat agents** and **events** are untrusted: they can be auto-filed (supervisor, rules, Jev) only into directives no broader than Sidekick, so a misfile can only narrow. Jev never sees content, only titles and types (WS31-66, [[spec-familiar-p3]] P7). | user (P0 review) |
| D20 | Restart | Schedules resume on their own after login (reverses Krew D20). A run that was interrupted mid-write resumes only after you confirm it from the inbox. *Amended 2026-10-30 (chains):* a chain step cut off by a restart retries on its own only if its worktree is clean (it stopped between commits). With uncommitted changes the chain parks until you choose (WS31-65). | user (P0 review) |
| D21 | Desktop notifications | When the window is hidden, an approval request or a run that ends `blocked` (connector auth, a claim conflict, a budget hit) raises an OS notification and a tray badge. `auto + report` notices only update the badge. Both can be turned off (reverses part of Krew D60). On macOS the tray is the menu bar item (Q4). | user (P0 review) |
| D22 | Brands at launch | **Claude, Codex, Cursor, Kiro and the HTTP brands.** All five passed the WS31-1 gate probe (§14.1). Antigravity is excluded: it gates shell and MCP calls, but file writes anywhere under home land without a prompt, so the gate can't keep it out of the main checkout. *WS31-26:* passing the gate probe isn't enough to be picked as a mandate's model. A brand joins `FAMILIAR_VERIFIED_BRANDS` only once a live Familiar run on it has passed gate denials, the `kleron_familiar_*` tools, findings, and cost and quota accounting. Only Claude is in the list so far. *WS40-10:* Antigravity can be gated on `agy acp`. Its `PreToolUse` hook (`.agents/hooks.json`) holds every call, writes included, in `default`, `accept-edits` and under `--dangerously-skip-permissions`, and holds the same on a Gemini API key as on the subscription (wiki `spike-agy-acp-probe`). So it is in `TOOL_GATE_BRANDS`, but only on a key or Vertex sign-in. A gated session refuses the Google subscription before it spawns agy, and again when `session/new` reports `_meta.antigravity.tier`, because the subscription's terms don't allow unattended work. Cascade refuses a gate. Antigravity hasn't joined `FAMILIAR_VERIFIED_BRANDS`. | user (P0 review) |

## 3. Vocabulary

*Revised 2026-10-30 to the current model.*

- **Familiar:** the one agent. It has a name you choose, a one-line role, and an animal avatar ([[spec-familiar-avatar]]).
- **Project access:** the approved ceiling for one project, or the personal one: allowance, outward tiers, default agent and effort, routing profile, checks, channels, trusted MCP servers. One per project. (Before P2.7, half of a "mandate".)
- **Directive:** a live scope under a project access: name, one-line purpose, body, match rules, and optional narrowing overrides (tiers, agent, routing, sub-budget, schedule). Many per access, all live at once; the seeded **Sidekick** directive is the default and can't be deleted. Directives can only narrow their access (SK6). The UI calls them Directives (WS31-63).
- **Request:** the one building block for work you (or a chat, a schedule, an event) ask for. A request is a threaded feed card: you can reply to it, it can start zero or more runs, and it can continue in chat. Its `source` is `tell | ui | chat | schedule | event`, and it is **filed** to a directive (explicit, supervisor, match rules, Jev, or the Sidekick default).
- **Goal:** a unit of code work. A kanban card assigned to Familiar, a card a chain works, or a `goalRef: null` run started from a request.
- **Chain:** Familiar owning a workstream: it works the cards serially in dependency order on a local phase branch and comes back with one PR per **landing** ([[spec-familiar-chains]]). The word "episode" is retired (WS31-64).
- **Trigger:** what starts a run: `goal`, `schedule`, `steer` (a supervisor turn for a request, a steer, or a chain coordinator), `resume`, and from P3 the event sources. `repo-event` and `ticket-event` exist in the type but nothing produces them yet.
- **Run:** one wake, going from trigger to plan to steps to outcome. Each run has a recovery record, as in Krew: stage, executor/session, notes, worktree, commits, dirty files, stop reason. It carries its `directiveId` and, when it belongs to one, its `requestId`.
- **Step:** one executor dispatch inside a run, either an agent turn or a delegate job. (A *chain step* is different: one card in a chain, which may take several runs.)
- **Action class:** a category of tool call that the gate recognizes (§6).
- **Tier:** what the gate does with an action class: `auto`, `auto + report`, `ask`, or `never`.
- **Approval:** a feed card for an `ask`, holding the exact action, payload and the agent's `why`. It ends as approved (with a one-shot grant), denied, or expired.
- **Proposal:** a feed card for a persistent edit Familiar suggests (a looser tier, a new schedule, a trusted server). Tightening applies at once; loosening waits on Approve (summary S11).
- **Allowance:** a project access's recurring finite budget, renewed daily (Krew D48): runs, wall-clock time, $ for paid HTTP and API-billed Claude, plus the quota reserve. A directive can carry a tighter sub-budget, and a chain an optional cap per landing.
- **Brief:** the scheduled digest across all project accesses, written as prose with details behind a disclosure (WS31-70). From P3 it opens as a request you can reply to.
- **Feed:** the panel's main tab (it was the Inbox): requests, run cards, approvals, proposals, chain cards and the digest, newest at the bottom, in Familiar's voice.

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
│  ├ Grants (one-shot, for agent push/PR/merge/comment, D13)        │
│  ├ Budget (ProviderUsageService, route log)                       │
│  ├ Uptime (tray, keep-awake, login item)                          │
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
- WS31-4 audits every `getCurrentProjectPath()` call a Familiar session can reach and lists the ones that must take the bound root. That covers the kanban, wiki, artifact, chat, conversation and workspace tools, `TaskWorktreeService`, and the `KanbanService` resolver. The results are in §14.4. A session carries two roots: `projectRoot`, the PM root that owns `.kleron/` and `chat.db`, and `cwd`, its Familiar worktree. Bound sessions get root-bound service instances and a `familiar` tool-gate profile.
- The personal mandate is bound to a scratch directory, `userData/familiar/personal/`, and the project tools (kanban, wiki, artifacts) aren't available to it.
- *Amended 2026-10-30:* the personal access keeps the scratch folder. A request with no project in scope binds to the active repo's project access when it opens (D16 amendment), so it gets that project's tools.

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
| `ledger` | spend and quota draw per mandate per day; host-level spend sits under a `host:<job>` key (WS31-19) |
| `briefs` | rendered brief markdown and its sources, per day |
| `schedule_state` | per schedule source: the last slot dealt with, when it last fired and how, and a pending catch-up offer (WS31-18) |
| `upkeep_findings` | per mandate, template and finding key: severity, title, its triage card, first and last seen, resolved (WS31-20) |
| `catalog_refreshes` | the newest 8 model catalog refreshes: merged snapshot, static gaps, and the report against the one before (WS31-22) |

Outward actions are logged to `userData/familiar/audit.jsonl`: action, payload hash, approval id and result, with no message bodies. This mirrors Remote's audit log.

*As built (WS31-19):* `003_host_ledger.sql` rebuilt `ledger` without its foreign key to `mandates`, so the brief's summary call can be charged to `host:brief`. An `AFTER DELETE` trigger on `mandates` keeps the cascade for mandate rows. `briefs` is read by `listBriefs` (newest day first) and `getBriefBefore(day)`, where the next brief's window starts.

*As built (WS31-11):* one line per gate decision on an outward class (`push`, `open-pr`, `comment`, `merge`, `send`, `spend-over`, `money`) or on any call a grant passed. Each line holds the tool name, the call's payload hash, the approval id and a result: `queued`, `denied`, `ok` or `failed` (read from the matching tool result), or `allowed` when the run ended before a result came back.

### 5.4 Scheduler

- **Schedules per mandate:** allowed weekdays, working hours, quiet periods and timezone (Krew D49). Working hours apply to scheduled runs only (Krew D51).
- **Wall-clock checks instead of long `setTimeout`s:** the scheduler ticks once a minute and also re-checks on the `powerMonitor` `resume` and `unlock-screen` events, because timers don't fire while the machine sleeps. `unlock-screen` is macOS and Windows only, so `resume` is the cross-platform signal (§14.3).
- **Catch-up:** missed runs merge into one catch-up run (Krew D49). Unlike Krew, the catch-up runs on its own within the allowance, unless the mandate says to offer it instead.
- **The brief** is a built-in schedule (default weekdays at 08:00 local time).
- **Timezones and DST:** schedules are stored in local wall time plus an IANA zone, and the next fire time is computed in that zone.

*As built (WS31-18):* `src/main/familiar/scheduler.ts` runs `ScheduleSource`s (the brief, upkeep jobs, catalog refresh) on the host's 60 s pump and on `resume` / `unlock-screen`. Wakes less than 10 s apart count once, and overlapping ticks coalesce. The slot math is in `src/shared/familiar/wallClock.ts`. It uses `Intl` only: a spring-forward gap fires at the next valid minute, and a fall-back repeat fires once, at its first occurrence. Each source's `schedule_state.last_slot_at` is its watermark:

- **A new source** starts from now; nothing before it registered is missed.
- **A catch-up** is a source with more than one missed slot, or one slot first seen more than 2 minutes late (a sleep the OS didn't report). It fires once, for the latest slot, with `catchUp: true`.
- **An `offerCatchUp` source** stores the offer in its row instead, and the inbox derives a `catch-up` item from it (Run now / Skip). A later on-time slot drops the offer.
- **Skipped instead of caught up:** turning Familiar off marks every row `off`, and a source whose `active()` is false (its mandate is paused) is marked `paused`. Slots missed in either state are skipped. A quit leaves rows alone, so startup catches up (D20, Q2).
- **Keep-awake (D10):** each tick holds or releases one `holdAwake` with `familiar.keepAwake` (default on).

*As built (WS31-19):* the brief is the host-level source `brief` (`briefScheduleSource` in `src/main/familiar/brief.ts`), registered by `FamiliarHost.start()`. It reads `familiar.brief.time` (`HH:MM`) and `familiar.brief.weekdays` (`mon` … `sun`, default Monday to Friday) in the system timezone on every check, so a settings change applies at once: the host ticks the scheduler on any settings change. `familiar.brief.enabled` is the source's `active()`, so a brief missed while it's off is skipped. A missed brief catches up on its own, once (Q2). `fire` starts the brief and returns without waiting, because the summary call can take a while and the pass shouldn't wait on it.
- **Mandate schedules** hold a list of jobs (`MandateSchedule.jobs`), each with its own weekdays and times. WS31-20 edits and runs them. Migration `002` turned P1's single weekdays/times pair into an empty job list.

*As built (WS31-20):* upkeep lives in `src/main/familiar/upkeep/`.
- **Templates** (`UpkeepTemplate`, `upkeep/types.ts`) either `collect` findings in the host with no agent, or give a RunEngine run a `prompt` that ends on an explicit ask. `upkeep/registry.ts` lists the built-ins. A template declares numeric options (stale branches' `staleDays`), and each job stores its values in `ScheduledJob.options`.
- **Jobs:** the mandate form's Upkeep step has one switch per template, plus its days, times and options. A template is at most one job per mandate, and the job id is the template id. A job you switch off stays on the schedule, disabled. Changing jobs changes the schedule, so the mandate needs re-approval.
- **Sources:** `Upkeep.sync()` registers one source per job, `mandate:<id>:job:<jobId>`, on start and on every mandate change. A source is inactive while its job is off or its mandate isn't active, so the slots it misses are skipped rather than caught up. Slots keep to the mandate's zone, working hours and quiet periods.
- **Collect runs:** a `collect` template runs in the host. It's recorded as a `schedule` run with `recovery.executor: 'host'`, and it never takes the writer lease. A quit mid-check marks it `failed`, not `interrupted`: the next slot runs it again.
- **Agent runs:** an agent template queues a `schedule` run whose `Run.job` (the `runs.job` column, migration `004`) holds the job id, template id and title, the catch-up flag and `previousRunAt`. The run takes the writer lease and detaches the Familiar worktree at the default branch's tip (`origin/HEAD`, else `main` or `master`). It cuts no branch and binds no card. Its prompt is `buildUpkeepPrompt`, with the template's task last. A `resume` carries the job.
- **Findings:** they arrive through `kleron_familiar_findings` (class `read`, Familiar profile, project mandates only) or from `collect`. `upkeep_findings` dedupes them per mandate, template and key. A new finding files a triage card: `bug` for `high`, `suggestion` otherwise, labelled `familiar-upkeep`, with its text fenced as repo data (D19). A finished run (`done`) resolves the open findings it didn't report. A failed one resolves nothing. A finding that comes back after its card was closed gets a new card.
- **Grouped templates** (decided 2026-10-26, after stale branches found 362 branches on this repo) file one card for all their open findings instead of one each. Familiar rewrites that card's list while it's open. Once you close it, a new card is filed only when a new finding turns up. Stale branches is grouped.
- **The brief:** the `upkeep` contributor lists each mandate's findings that were new or resolved in the window.

*As built (WS31-21):* two more templates.
- **Agent template prompts** may be async, and may return null when there's nothing to check. A null ends the run `done` with no agent. `UpkeepContext.openFindings` lists the template's findings still open, so a template that only looks at what's new re-checks them. Otherwise a finished run would resolve them.
- **Dependency scan** (`dependencies`, collect, grouped: this repo's first scan found 141 findings, 52 of them high). It detects one ecosystem per language from the root's lockfiles and manifests: npm, pnpm or yarn; uv, poetry or pip; cargo; go. It then runs that ecosystem's read-only JSON audit and outdated commands through `upkeep/exec.ts`, which uses the login shell's PATH and Windows `.cmd` shims.
  - Commands: `npm audit` and `npm outdated`, `pnpm audit` and `pnpm outdated`, `yarn audit` (Yarn 1), `pip-audit --no-deps --disable-pip` over `requirements.txt` or a temp `uv export` / `poetry export`, the project `.venv`'s `pip list --outdated` (or `uv pip list --outdated`), `cargo audit` and `govulncheck`.
  - Keys are `<eco>:<pkg>@<advisory>` and `<eco>:<pkg>@major<N>`. Critical and high advisories are `high`, other advisories `warn`, outdated majors `info`.
  - A missing tool, a missing cargo plugin, or a command that fails without JSON becomes a note on the run, not a finding.
  - Nothing that installs, updates or fixes is ever run. The parsers live in `dependencyParse.ts`.
- **Doc drift** (`doc-drift`, an agent run).
  - The task fences the default branch's commits since the job last ran (`RunJob.previousRunAt`), or the last `firstRunCommits` (default 50) on its first run. It lists the README, `docs/**/*.md` and `.kleron/wiki/spec-*.md`, and the findings still open.
  - Keys are `doc-drift:<path>#<section>`.
  - Reading goes to `kleron_delegate` as `read-digest` capped at `cheap`. The host pins those calls to the mandate's routing profile (WS31-27), so the prompt no longer names it.
  - Its route hints, for a routed mandate, are `taskClass 'review'`, `maxTier 'standard'`.
  - With no new commits and nothing open, it returns null.

*As built (WS31-22):* the model catalog refresh is the host-level source `catalog` (`src/main/familiar/catalogRefresh/`). It runs Mondays at 07:30 local time, before the default brief, while `familiar.catalogRefresh.enabled` is on (default on, `ungated`). A missed slot catches up once (Q2). The palette's "Familiar: Refresh model catalog now" runs it on demand.
- **Reading:** `readCatalogs.ts` (electron-bound) reads through the app's own paths. OpenRouter, Vercel AI Gateway and Ollama go through `resolveProvider(brand).listModels()` after `invalidateCatalog()`. Ollama's list is its installed models. Kiro goes through `kiroCatalog.list(true)`, behind the same CLI check as `kiro:listModels`. A brand with no key or no CLI is left out. A read that fails keeps its last good list, so it never reads as every model retired.
- **Diff** (`diff.ts`, pure): models added and retired, price changes where both rates are known on both sides, and context-window changes. The first refresh is the baseline.
- **Static gaps:** OpenAI models a gateway lists (`openai/…`) that `modelCapabilities.ts` lacks. That table is OpenAI-only, so nothing else is checked. Only gaps new since the last refresh are reported.
- **Notice:** one `report` notice when a model in use is retired or its price moves 20% or more. "In use" means a routing profile's ladder, a project mandate's profile (the active one when it names none), or a card's preferred agent on a mandate's board. All three are matched as `<brand>:<model>`.
- **The brief:** the `catalog` contributor renders the window's refreshes. It says nothing when nothing changed, so a second refresh with no upstream change adds nothing. It never edits settings, profiles or mandates.

### 5.5 Watchers

> **Superseded 2026-10-30 by [[spec-familiar-p3]] §4.4 (event sources).** Events open requests instead of runs, the first sources are `ci`, `board`, `gh-inbound` and `release`, and filing replaces Jev triage. The original design is kept below for reference.

- **Repo & CI:** per project mandate. `git fetch` on an interval, plus the GitHub REST API with ETags for PRs, CI runs and review requests. The token lives in `SecretsService`, and only GitHub is supported at launch. The interval defaults to 10 minutes and backs off when idle. Watchers stop during quiet periods unless the mandate allows otherwise.
- **Tickets:** use the WS30 adapters once they're built, with the same normalized model, detecting changes by `updated_at`.
- **Triage:** watchers only turn changes into trigger records. Jev triage (Krew D38) decides whether to ignore the change, note it for the brief, or start a run. Rules come first, then asking you (Krew D39). No speculative agent turns.

### 5.6 RunEngine

1. **Accept a trigger.** Check that the mandate is active, that the allowance and quota reserve permit a run, and that the project's writer lease is free. Otherwise queue it.
2. **Assemble the prompt** from:
   - Familiar's role and the mandate brief.
   - The trigger payload, wrapped and labelled as untrusted data (D19).
   - Relevant notes, ranked by Jev. *As built:* the 20 newest notes (`PROMPT_NOTES_MAX`); Jev ranking was never built and is dropped (2026-10-30).
   - This mandate's tier table, in plain words. *Since P2.7:* the directive's body and the effective tiers (access ceiling narrowed by the directive).

   The prompt ends on an explicit ask ([[opus-55-continues-unfinished-user-turn]]).
3. **Prepare the Familiar worktree** for code work (D15).
   - *As built (WS31-10):* the worktree lives at `.claude/worktrees/familiar` in the mandate's project, and each card gets a `wt/familiar-<card>` branch. The `wt/` prefix keeps it in `listWorktrees`, so the card binding (conversation id `familiar:<runId>`) survives the project-open prune, and `handleWorktreeMerged` and `handleWorktreeDiscarded` find it. The prune still drops an earlier card's binding once the worktree has moved to a later card's branch. Git always runs against the project, never the window's active repo.
4. **Dispatch steps** through `ExecutorRegistry`:
   - `local-agent`, with the injected PolicyGate permission handler and the bound project root.
   - `delegate`, for cheap read and digest steps.

   The run's session gets a Kleron MCP endpoint bound to the project, with two new tools:
   - `kleron_familiar_request` asks for an outward action (`push`, `open_pr`, `merge`, `comment`, `send_email`, `calendar`, `notion_write`, `spend`) with an exact payload. It returns an approval id immediately (D14). For git actions the payload names the branch or PR number and the remote. Approval turns it into the one-shot grant that D13 describes.
   - `kleron_familiar_remember` writes a memory note for this mandate.
   - *As built (WS31-10):* both tools resolve their run from the session id (`exec-local-agent:<runId>:…`). A request needs a target for git actions and a remote for `push`. Other actions need the tool and its exact input, hashed the way the gate hashes that call. A duplicate request returns the pending approval. The gate's own `deny-queue` decisions write the same rows. The policy classes `kleron_familiar_remember` as `read`.
5. **Record events.** Compact events go into `run_events` through the existing `onBroadcast` tap, filtered to the run's conversation id.
   - *As built (WS31-10):* events are kept per run under `RUN_EVENT_CAP` (500), using `TurnJournal`'s skip list, with text clipped to 400 characters. Policy decisions other than plain `allow`, requests and safe retries are recorded too.
6. **End in one state:**
   - `done`: a summary plus what it changed.
   - `waiting-approval`.
   - `parked`: blocked on something other than an approval.
   - `failed`.
   - `interrupted`: a recovery record was written.

Limits and model choice:

- **Concurrency:** at most 2 runs at a time by default, and one writer per project.
- *As built (WS31-10):* a queued run's `recovery.stopReason` says what it waits for (run slot, writer lease, mandate, runs or $ for the day, quota). The quota reserve is Krew D27's 80% on any window of the agent's subscription brand. An unreadable meter lets the run go (D28). A run that times out after only `read` or `run-checks` calls, and that left the worktree as it was, is retried once. Otherwise it ends `interrupted`. Queued runs are re-checked every minute and whenever a run ends.
- *As built (WS31-25):* admission (`RunEngine.billingFor`) decides each Claude run's billing once, by the mandate's `allowance.claudeBilling`:
  - `subscription`: as before. Past the reserve, the run waits.
  - `api`: needs the `anthropic.apiKey` secret, or the run parks with a `blocked` notice. It skips the quota reserve and waits only on the daily $ cap.
  - `overflow`: the subscription until a window passes the reserve, then the key instead of waiting. With no key it waits; with the cap spent it waits on both.

  The run's `ExecutionRequest.billing` reaches `ClaudeStreamSession`, whose `claudeSessionEnv` adds `ANTHROPIC_API_KEY` and drops `ANTHROPIC_AUTH_TOKEN` for `api` only, so chats never see the key. The parser carries the init's `apiKeySource` on `agent:started` and `turn:start`. `LocalAgentExecutor` kills an `api` run unless it reads `ANTHROPIC_API_KEY` (`none` means the subscription login). An API run's `costUsd` goes to the ledger's `spendUsd`, not `quotaDraw`. `RecoveryRecord.billing` records what each Claude run used, and the Runs tab shows "API credits" on those runs. Other brands have no billing. The `kleron_delegate` jobs a run starts keep their own routing profile.
- *As built (WS31-26):* admission works out each run's agent before the quota check (`familiar/runAgent.ts`, `resolveRunAgent`). The order of precedence:
  1. A `resume` run keeps the `agentId` and `effort` its run recorded.
  2. Otherwise the upkeep job's `agent` override comes first.
  3. Then the card's `agent` and `effort` (goal runs only).
  4. Then `Mandate.agent`, and last of all bare `claude`, the CLI's default model.

  A card's catalog id (`claude-opus-5.5`) maps through `knownLocalAgent`, which is `resolveLocalAgent` without its catch-all Claude fallback. A card agent that is unknown, or on a brand outside `FAMILIAR_VERIFIED_BRANDS`, falls back to the mandate's agent and leaves a note on the run. A job, mandate or recorded agent that fails the check parks the run. Saving a mandate refuses one too.

  The run's own brand drives `quotaBlock`, the paid-brand ledger split, Claude billing (which applies only when the brand is `claude`) and `familiarToolGate`. `ExecutionRequest` carries the `agentId` and `effort`, and `RecoveryRecord` records them from the moment the run starts. `RunEngineDeps.agentId` is gone. The Runs tab, its detail pane and the brief show each run's model (`runAgentLabel`, e.g. `Sonnet 5.5 · medium`).

  `Mandate.agent` is a new `mandates.agent` JSON column (migration 006). A job's override lives on the job in the schedule JSON, and collect templates drop it. The doc drift template suggests Sonnet 5.5 at `medium`, shown as a hint, never applied.
- *As built (WS31-27):* routing per mandate (D9).
  - **Pinned delegate calls.** `FamiliarToolBridge.delegateProfile(conversationId)` returns a live run's `Mandate.routingProfile` (null is the default profile), and undefined for any other session. `kleron_delegate` and `kleron_delegate_route` run the call through `pinDelegateProfile` (`kleron-tools/delegatePin.ts`). It uses the pin when `profile` is omitted, refuses another profile with the reason, and, while smart routing is on, refuses a `model` that isn't on the pinned ladder. A pinned profile that was deleted refuses every call. A run's own delegate calls keep the usual peer cap, so they route at least one tier below the run's model.
  - **Routed agent.** `FAMILIAR_ROUTED_AGENT_ID` (`route`) is a choice in the mandate's and the job's agent picker. Its effort goes on the routed model, and is dropped, with a note, for a brand that can't take it. In `resolveRunAgent` a card that names its own agent beats a routed mandate, a card that only sets effort puts it on the route, and a resume keeps the model it recorded. Admission routes before the quota and billing checks, so the routed brand drives `quotaBlock`, Claude billing and the paid-spend cap.
  - **Hints** (`familiar/runRoute.ts`, `runRouteHints`). Goal runs are `codegen` at `minTier 'standard'`. A card at `high` or `urgent` priority raises that to `strong`, and so does a `tier:<tier>` label, but neither can lower it. An upkeep run takes its template's `routeHints`, else `review`.
  - **The router.** `routeFamiliarRun` (`services/delegate/index.ts`) calls `routeDelegate` on the mandate's profile with no peer cap, since no agent calls the run. It drops the `local` tier unless the profile's new `familiarLocal` switch is on (Settings → Routing, default off). `refuseRouteCandidate` takes ladder entries out of the roster: brands outside `FAMILIAR_VERIFIED_BRANDS`, `tools: false`, or a known context under 64k tokens. `routedRunAgent` checks the pick again. Router off, profile missing or nothing left all fall back to the mandate's fixed agent, or the Claude default, with `route.fellBack` and a note. It never falls back to `defaultDelegate`.
  - **Escalation.** With the profile's `escalateOnFailure` on, `RunRoute.escalationPath` holds the next models up. A run whose attempt ends `failed` reruns once on the first verified one, but only if it is an upkeep run, or a goal run that allowed nothing past `read` / `run-checks` in any attempt and left the worktree as it was. A model on another brand has to pass the billing check itself. The escalated run records `route.escalatedFrom` and a note.
  - **Visibility.** `RecoveryRecord.route` (`RunRoute`) holds the profile, model, tier, confidence, source, reasons and escalation. A `familiar:route` event is written at launch and again on escalation. The Runs tab shows `Routed: Sonnet 5.5 (standard)` (`runRouteLabel`), or "Routing fell back", and its detail pane has a Route row. The brief's run line adds "routing fell back: …" or "escalated from …".
- **Model choice:** each step goes through the router using the mandate's routing profile (pinned by the host, WS31-27). Capacity-driven model switches are allowed only for reads and for steps marked small and low-risk (Krew D25). At the reserve threshold, Familiar does a bounded handoff, then reroutes or waits (Krew D26).

### 5.7 PolicyGate and enforcement

The gate sorts each tool call into an action class (§6) and looks up its tier. The order is: the hard-coded `never` set, then the mandate's override, then the global table. It then allows the call, allows it and reports, denies it and queues an approval, or denies it outright. Unknown tool calls get `ask`. Classification is deterministic code, not a model call.

| Brand | Interception point |
|---|---|
| Claude | A per-run PreToolUse hook (matcher `*`) is the primary gate, because it runs even when your own Claude settings allow a command. `can_use_tool` permission requests in `default` mode are the backup. |
| Codex | A per-run PreToolUse hook (matcher `*`, `--dangerously-bypass-hook-trust`). The sandbox is not the gate (§14.1). |
| Cursor | A per-run plugin (`--plugin-dir`) with `preToolUse` plus `beforeMCPExecution`. |
| Kiro | ACP `session/request_permission`, answered main-side. |
| HTTP (Ollama, OpenRouter, Vercel, Kimi) | The top of `HttpAgenticSession.runTool`, plus the delegate's `commandPolicy`. |
| Antigravity | On `agy acp` with a Gemini API key or Vertex only (D22, WS40-10): a per-run `PreToolUse` hook in the worktree's `.agents/hooks.json` (matcher `*`), hidden through `.git/info/exclude`. It answers `deny` with the reason, or `ask` (agy's own policy) for an allow, never `force_ask`, because a rejected permission request ends agy's turn with no reply. agy's later `session/request_permission` for the same call id gets the hook's verdict back from the ledger. The run fails closed if the hook can't be placed. |

All four hook and ACP routes reuse the delegate shell gate's transport (`src/main/services/delegate/shellGate.ts`, `adapter.shellGate` recipes) with wider matchers. The details are in §14.1.

Connector sends, such as Gmail `send_message`, are recognized by MCP tool name. On `ask`, the call is denied with the message "queued as approval #id — save a draft and continue". When you approve, a short resume run gets a one-shot grant that matches the tool and the payload hash. Git grants match on action, branch or PR number, and remote (D13), not on the exact command string. That way a retry with a harmless extra flag still passes, and a force flag never does.

*As built (WS31-11):*
- A denied call's reason names the approval (`This is approval #<id>`).
- `familiar:approve` and `familiar:deny` decide approvals over IPC. Approving mints a grant whose id is the approval's. A live run's gate takes it at once, a queued run starts with it, and a stopped run (`waiting-approval`, `interrupted`, `parked`) gets a `resume` run holding it. That run's prompt lists what was approved.
- A resume run takes over the run's other pending approvals. A grant approved mid-run that went unused resumes the run.
- Denying leaves the run as it is. Once nothing a `waiting-approval` run waits on is pending, the run itself shows in the inbox with Resume and Discard.
- Approvals expire after `familiar.approvalExpiryHours` (default 48), checked every minute and on approve. A failed run expires its pending approvals.

### 5.8 Inbox and channels

- **Inbox items:** approvals, notices (`auto + report` actions, run results, failures) and the brief.
- **Desktop** (on by default): the FamiliarPanel Inbox tab and a tray badge. A toast appears when the window is visible, and an OS notification when it's hidden (D21).
- *Amended 2026-10-30:* the Inbox is now the **feed** ([[spec-familiar-summary]] S4, [[spec-familiar-sidekick]] §4.1).
- **Push relay** (off by default): an HTTP POST to any ntfy-compatible service, with the server URL, topic and optional token kept in `SecretsService`. It sends titles and counts only, never content, and a deep link opens Kleron. Approving still happens in Kleron. *Carded in P3 as WS31-80 ([[spec-familiar-p3]] §4.5).*
- ~~**Email** (off by default): the brief and approval digests, sent only to you by a short Claude run using the Gmail connector.~~ *Dropped 2026-10-30.*
- **Filters:** each channel has event filters (approval needed, run failed, brief ready) and quiet periods.
- *As built (WS31-11):*
  - A new approval or a parked run sends a `FamiliarNotice`. While the window is visible, the renderer toasts it (`familiar:notice`).
  - While the window is hidden, it raises an OS notification and counts toward the badge: the tray tooltip on Linux and Windows, `app.setBadgeCount` where the OS has one. `auto + report` notices only count.
  - Showing or focusing the window clears the count. `familiar.desktopNotifications` turns off the hidden-window half.
  - There's no `blocked` run state. A blocked run is `parked`, and `recovery.stage` and `stopReason` say why.
- *As built (WS31-19):* a scheduled brief sends "brief ready" as a `report` notice with `toast: true`. It toasts while the window is visible, with a Read brief action that opens the Brief tab. While the window is hidden it only adds to the badge, with no OS notification (D21). Generate now sends no notice.

### 5.9 Uptime

- **Close to tray:** while `familiar.enabled` is on, closing the window hides it to the tray on Linux and Windows. macOS keeps its dock behavior and adds a menu bar item, which needs a macOS tray path because `createTray()` skips darwin today.
- **Single instance:** `requestSingleInstanceLock` stops a login start and a manual start from running twice.
- **Start at login, hidden:** `setLoginItemSettings` on macOS and Windows, an XDG autostart `.desktop` file on Linux.
- **Keep-awake (D10):** blocks idle sleep only. The display may still turn off and the screen may still lock; runs carry on behind the lock screen.
  - **Plugged in:** hold it whenever `familiar.enabled` is on.
  - **On battery:** hold it only while a run is active or a schedule is due within the next few minutes.
  - **Power source:** the scheduler's minute tick reads `powerMonitor.isOnBatteryPower()`, because the `on-ac` and `on-battery` events are macOS and Windows only.
  - **Mechanism:** on macOS and Windows, `powerSaveBlocker.start('prevent-app-suspension')`. On Linux that call holds nothing, so take a logind `sleep:idle` block inhibitor instead (§14.3).
  - **User-requested sleep:** closing the lid, choosing Sleep, or the power button is always respected. On Linux, never take `handle-lid-switch`. Missed runs catch up on `resume` (§5.4).
- **Wake timers: deferred.** WS31-3 showed they work on all three OSes. macOS needs root for each one, and a woken machine needs keep-awake anyway, so keep-awake replaces them for now. §14.3 keeps the findings in case they come back.
- **Quit:** quitting while runs are active offers Stay, Pause and quit, or Finish current runs then quit (Krew D21–D22).

### 5.10 Renderer surface

- **FamiliarPanel** (Advanced, docked right): tabs for Inbox, Brief, Runs, Mandates and Policy. Nuxt UI throughout (`UTabs`, `UTable`, `UCard`, `UBadge`, `UModal`, `USelect`, `UForm`), with no scoped CSS ([[nuxt-ui-no-scoped-css]]).
- **Settings tab** in `src/renderer/src/components/settings/` for `familiar.*`: enabled, name, uptime options, channels, default tier table, concurrency, poll intervals, and the default daily cap.
- **Command palette:** Familiar: Open inbox, Run now…, Pause all, Resume, New mandate. **Shortcut:** open the inbox.
- **Chat:** ~~"Draft a mandate" starts a chat that produces a mandate draft for you to approve (Krew D23).~~ *Dropped 2026-10-30, never built:* directives are small forms, and a Tell can propose one. The Runs tab offers "Continue in chat" for brands that can resume a session (P2); requests offer it too (P2.7).
- *Amended 2026-10-30:* the tabs are now the feed (was Inbox), Brief, Runs (with Chains, and from P3 Schedules), Directives (was Mandates, WS31-63) and Policy. The Mandates as-built notes below describe P1; the approval rules are superseded by SK6 (tightening applies at once, loosening needs Approve).
- **Tier metadata:** `familiar.enabled` gets `{ min: 'advanced' }`; sub-settings are `'ungated'` with reason comments. Record these calls in the tier table in [[spec-experience-modes]].
- *As built (WS31-13):*
  - The panel's `featureKey` is `familiar.enabled` (`minTier: 'advanced'`), so it exists only while Familiar is on. It shows Inbox, Runs, Mandates and Policy. There's no Brief tab: today's brief is an inbox item. (WS31-19 added the Brief tab.)
  - **Inbox:** each approval shows its summary, action class, brand, tool, the grant it would mint and the exact payload, with Approve, Deny and Open run. Stopped runs offer Resume, Discard (after a confirm) and Open. Decisions go over `familiar:approve`, `familiar:deny`, `familiar:resume` and `familiar:discard`, and none of them waits on the agent (D14).
  - **Runs:** a table of the newest 200 runs. Selecting one shows its details, its recovery record and a timeline from `run_events` (`familiar:runEvents`).
  - *As built (WS31-15):* a run's detail also has a Branch card. It shows the branch, base, changed files, what the shared worktree and the main checkout have checked out, and the branch's PR (`gh pr list --head`). Actions: Review changes (opens the review diff tabs), Open PR, Terminal (opens in the Familiar worktree) and Check out (switches the mandate project's main checkout to the branch). Main reads all of it from git in the mandate's project (`familiar:runWorkspace`, `familiar:runDiff`, `familiar:checkoutRunBranch`), not from the worktree folder, because the worktree detaches between runs and moves on to other cards. The agent-worktree Merge and Discard actions are left out: they remove the worktree, which every card shares.
  - **Mandates:** P1 edits project mandates with a `UForm` modal (`familiar:saveMandate`), and new mandates save as drafts. The brief is `Mandate.body`, written as `## Goals`, `## Exclusions` and `## Acceptance criteria` sections (`shared/familiar/mandateBody.ts`). Changing the project, schedule, allowance or tiers clears `approvedAt` and returns the mandate to `draft`. Approve, Pause and Resume use `familiar:approveMandate`, `familiar:pauseMandates` and `familiar:resumeMandates`. A project has at most one active mandate, because the RunEngine runs one per project.
  - **Policy:** the §6 table (now `shared/familiar/tiers.ts`, shared with the PolicyGate), with `money`, `config` and `unknown` marked fixed, plus one column of overrides per mandate.
  - **Palette:** Open inbox, Run now… (pick a card no chat holds and queue a `goal` run), Pause all mandates, Resume all mandates and New mandate, all gated on `familiar.enabled`. Resume all skips a mandate whose project already has an active one. The `familiar.openInbox` shortcut defaults to `Ctrl+Alt+I`. Notice toasts carry an Open inbox action.
- *As built (WS31-19):* the brief.
  - **Producer:** `produceBrief` (`src/main/familiar/brief.ts`) builds deterministic markdown from the store. Its window runs from the latest brief of an earlier day, or the last 24 hours when there's none, so regenerating today gives the same page. It writes one section per active project mandate:
    - done and failed runs that finished in the window, with each done run's summary, branch and PR (a GitHub PR URL found in the summary or the run's events);
    - parked runs and interrupted runs with no resolution yet, whatever their age;
    - pending approvals, as a count and the oldest's age;
    - cards Familiar worked that are in review now;
    - spend against the cap and quota draw, per local day in the window, from `ledger`.
  - **Contributors:** `FamiliarHost.briefContributors` is a `BriefContributors` registry. Each contributor returns sections for the window. One that throws is left out of that brief. Upkeep findings (WS31-20) and catalog changes (WS31-22) plug in here.
  - **Summary line:** one tool-less delegate job (`RunDelegateOptions.toolless`), routed as `writing` with `maxTier: 'cheap'`, with the sections in a fence longer than any backtick run inside them. Claude runs with `--strict-mcp-config --tools ""`, and Codex with a read-only sandbox. Cursor and Antigravity only lose the shell, so the job runs in an empty `userData/familiar/scratch` folder. No model, a failed job, or `familiar.defaultDailyCapUsd` already spent under `host:brief` ships the deterministic brief. The spend is charged to `host:brief`.
  - **Brief tab:** shows the selected brief (the newest by default) through the chat markdown pipeline (`renderMarkdownPlain`), with Generate now and Export, then a list of past briefs (`familiar:briefs`, newest 60). The inbox's brief item has a Read button that opens the tab.
  - **Export (D17):** `familiar:exportBrief` writes the brief as a `markdown` artifact titled "Brief for <day>" in the project you pick: the open project or any mandate's project. The folder must have `.kleron/`. Exporting the same day again adds a version to the same artifact, or nothing when the brief hasn't changed. Nothing else writes a brief into a repo.
  - **Palette:** Familiar: Generate brief now (`familiar:generateBrief`). A request while a brief is being written joins it.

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
| `push` | push a branch (agent, under a one-shot grant) | ask |
| `open-pr` | open a PR (agent, under a one-shot grant) | ask |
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
- *As built (WS31-20):* a run can carry its own tier layer, checked after the hard-coded `never` set and before the mandate's overrides (`tierFor(cls, overrides, runTiers)`). Upkeep runs get `UPKEEP_RUN_TIERS`: `worktree-write`, `push`, `open-pr`, `merge`, `comment` and `send` are `never`, so upkeep only reports. The run's prompt states the same tiers.
- Conditional rules come in P3, such as "auto-merge dependency bumps when CI is green" or "auto-push to `familiar/*` branches". They are `{ class, when, tier }` rows checked before the table. *2026-10-30:* not carded in P3; open question 4 in [[spec-familiar-p3]].
- *Since P2.7:* the order is the hard-coded `never` set, then the run's own tier layer, then the directive's narrowing overrides, then the project access's overrides, then the global table. A directive can only tighten (SK6).
- *Amended 2026-10-30 (WS31-67), MCP tools:* an MCP tool that no table classifies is `read` (auto) when its name starts with a read verb (`get`, `list`, `search`, `read`, `fetch`, `query`, `describe`, `find`, `lookup`, `show`, `view`); otherwise it stays `unknown` (ask). A project access can also **trust** a server: `read` makes all of its tools `read`, `all` makes them `auto + report`. Trust never reaches the outward classes or the claude.ai connector table, and directives can only narrow it. Before this, every non-connector MCP call asked, and one-shot grants on the exact input made a docs server ask once per lookup.

## 7. Mandates

> **Superseded 2026-10-29 by [[spec-familiar-sidekick]] §4.3 and §5 (project access + directives), renamed through the code by WS31-63.** In short: the ceiling fields below (allowance, Claude billing, agent and effort, routing profile, tier overrides, channels, checks) belong to the **project access**; the scope fields (name, goals, exclusions, acceptance criteria as the body, schedule) belong to a **directive**. Approval follows SK6: a directive that only narrows is live at once; one that schedules, swaps the agent or otherwise loosens needs Approve, and from steering it arrives as a proposal. The P1 text is kept below for reference.

A mandate has these fields:

- name, kind and project root
- goals: a card filter or explicit cards
- exclusions: paths or areas
- acceptance criteria and schedule
- allowance:
  - runs per day
  - wall-clock time per run: 10 minutes by default, with one safe retry (Krew D25 defaults)
  - $ per day for paid HTTP and API-billed Claude runs: $1.00 by default
  - Claude billing: subscription, API credits, or subscription then credits (D9). New mandates default to subscription then credits.
- agent and effort (D9): the Claude CLI default when unset. An upkeep job can override it, and a goal run's card can name its own.
- routing profile, tier overrides and channels

Rules:

- **Drafting and approval:** mandates are drafted in chat and approved in the panel. Changes to the schedule (a job's agent included), allowance (Claude billing included), agent or tiers need re-approval.
- **Pausing:** pausing a mandate stops new runs; the current run finishes or parks.
- **The personal mandate** has the same shape with kind `personal`. Its runs go only to brands that have the needed connectors (Claude at launch), and fail with a clear notice if no brand qualifies.

## 8. Lifecycle and recovery

- **Enable:** the first run asks for your Familiar's name and role, then offers to draft a first mandate. *2026-10-30:* there is still no first-run step; name, role and avatar are set in Settings → Familiar, and saving a project access seeds its Sidekick directive. A first-run step, when built, reuses `FamiliarAvatarPicker.vue`.
- **Close and quit:** see §5.9.
- **Restart and login:** schedules resume (D20). On startup:
  - Runs still marked `running` become `interrupted`. The host inspects the worktree and git state, writes a recovery record, and files an inbox item with Resume, Discard and Open.
  - Completed writes are never replayed.
  - *As built (WS31-10):* Resume queues a new `resume` run on the same branch and base. Discard resets the worktree off the branch, deletes it, unbinds the card and expires the run's pending approvals. Either one sets `recovery.resolution`, which takes the stopped run out of the inbox.
  - Outward actions aren't guaranteed to happen exactly once, but the audit log and payload hash make duplicates detectable.
- **Window state:** which project the window has open has no effect on any mandate. Closing all windows doesn't stop Familiar while it's enabled.
- **Disable:** stops the scheduler and watchers, parks running runs, and keeps the store. Chain ownerships stay assigned and resume picking cards on enable; open requests stay in the feed. What happens to deferred requests that fall due while Familiar is off is [[spec-familiar-p3]] open question 5.

## 9. Security

- **Prompt injection** through PR comments, ticket text, email and web pages is the biggest risk. The defences:
  - untrusted content is labelled as data (D19)
  - outward actions pass the gate only under a one-shot grant you approved
  - approvals cover an exact payload
  - grants are one-shot
  - unknown tool calls are denied by default
- **Testing the gate:** it is probed per brand (WS31-1) and unit-tested. A Familiar run can't be constructed without a gate, and `bypassPermissions` is rejected for Familiar runs.
- **Credentials:** granted git actions use your ambient `git` and `gh` auth, the same as any agent in Kleron. The host's own GitHub token (Q3: `gh auth token`, falling back to `SecretsService`) is never put in the agent's environment. Connector auth stays inside the CLI.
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
| D23: chat-drafted mandate | Kept (§7). *Dropped 2026-10-30, never built:* directives are small forms, and a Tell can propose one. |
| D25–D29: capacity and quota | Kept (D9, §5.6). |
| D38–D39: Jev consumers; rules first, then ask | Adapted: Jev handles trigger triage and note relevance (§5.5). *As built:* Jev files requests (rules first, then Jev, then the Sidekick default instead of asking, SK7). Note ranking was never built. |
| D45: only the human marks Done | Kept: `card-done` is `never`. |
| D47: one active assignment, writer lease | Adapted: one writer per project, plus a global run cap. |
| D48: recurring finite allowance | Kept (§7). |
| D49, D51: schedules | Kept. The catch-up runs on its own by default (§5.4). |
| D54: existing permissions, never raised silently | Kept and extended (D18). |
| D57: first slice | Adapted: one manual goal end to end, with no peers (P1). |
| D60: no desktop notifications | **Reversed in part** (D21). |
| D61: Advanced only | Kept (D12). |
| D62: leaving a repo pauses work | **Dropped.** Mandates don't depend on what the window has open. |
| Crews, peer review, domains, rooms (D4–D11, D14, D30–D35, and related) | Deferred to the roster phase (§12). *Dropped 2026-10-30* with the roster. |

## 11. Related work

- [[spec-kleron-remote]] stays separate and unchanged. ~~Once the headless host lands (P5), Remote's gateway can attach to it instead of the window.~~ The headless host is dropped (2026-10-30), so Remote keeps its "needs the window" limit for Familiar too.
- Ticket triggers depend on the adapters in WS30 [[spec-kanban-upgrades]] Part B.
- WS23 [[jev-decision-model-integration]] and [[routing-profiles]] supply routing, budgets and Jev.
- The tray, login item and keep-awake should land in WS22 Cross-Platform's platform layer.
- WS14 [[spec-artifacts]] covers exporting the brief.
- [[executors-remote-cli]]: the `claude-cloud` and `codex-cloud` executors remain available as later executor options, but aren't used at launch.

## 12. Phases

**P0: probes (cards cut).**

- WS31-1: gate probe per brand.
- WS31-2: connector probe.
- WS31-3: wake-timer and login-start probe per OS.
- WS31-4: project-binding audit.

Findings go into a "Probe findings" section in this spec, and the user reviews them before P1 cards are cut.

**P1: core runtime, manual goals only (cards cut 2026-10-25, target 0.27.0).**

| Card | Scope | Depends on |
|---|---|---|
| WS31-5 | Project binding: `projectRoot` and `cwd` from `ExecutionRequest` to the tool handlers, per-project services, the Familiar tool profile, and the `task-bindings:changed` fix (§14.4) | — |
| WS31-6 | PolicyGate core: classifier, tier table, one-shot grant matching (§6, D13) | — |
| WS31-7 | FamiliarHost, store and migrations, `familiar.*` settings and tier metadata, shared types | — |
| WS31-8 | An injectable permission handler on `LocalAgentExecutor`, and no `bypassPermissions` for Familiar (D18) | WS31-5 |
| WS31-9 | Per-brand gate wiring: fail-closed hooks, ACP and HTTP, and the missing-hook detector (§14.1) | WS31-5, WS31-6 |
| WS31-10 | RunEngine: manual-goal runs, `kleron_familiar_request` and `kleron_familiar_remember`, the claim check, recovery | WS31-5..9 |
| WS31-11 | Approvals: async deny-and-queue, one-shot grants, the `gh auth status` preflight, `audit.jsonl`, notifications | WS31-9, WS31-10 |
| WS31-12 | Board: assign a card to Familiar, and the assignee chip (Q5) | WS31-7 |
| WS31-13 | FamiliarPanel: Inbox, Runs, Mandates and Policy tabs, palette entries, shortcut | WS31-7 |
| WS31-14 | P1 acceptance in the real app | all of the above |

WS31-5, WS31-6 and WS31-7 share no files, so they can run in parallel. WS31-8 and WS31-9 both touch files that WS31-5 changes (`ExecutionRequest`, `LocalAgentExecutor`, `http-agentic/session.ts`), so they come after it. WS31-12 and WS31-13 can start once WS31-7 has fixed the shared types.

Acceptance: you assign a card to Familiar. It works in its worktree, then asks to push and open a PR. You approve in the inbox, and the agent pushes and opens the PR under the one-shot grant. The card is left for you to mark Done.

**P2: always-on, brief, upkeep (cards cut 2026-10-26).**

| Card | Scope | Depends on |
|---|---|---|
| WS31-16 | Platform: `keepAwake.ts` (logind `sleep:idle` inhibitor on Linux, `powerSaveBlocker` elsewhere) and `loginItem.ts` (XDG autostart, login items) in `src/main/platform/` (§14.3) | — |
| WS31-17 | Uptime: single instance, close-to-tray, hidden login start, macOS menu bar tray, quit prompt, `familiar.closeToTray` / `familiar.startAtLogin` | WS31-16 |
| WS31-18 | Scheduler: `ScheduleSource` engine on the host's minute pump, `resume` / `unlock-screen` re-checks, `schedule_state`, timezones and DST, one catch-up per source, keep-awake hold, `MandateSchedule.jobs`, the mandate Schedule section | WS31-16, WS31-17 |
| WS31-19 | The brief: host-level source, deterministic producer plus `BriefContributor` registry, optional tool-less summary line, Brief tab with history, export to artifact | WS31-18 |
| WS31-20 | Upkeep framework: template registry, report-only tier layer, `kleron_familiar_findings`, deduped triage cards, stale-branches template | WS31-18, WS31-19 |
| WS31-21 | Upkeep templates: dependency/CVE scan (deterministic) and doc drift (agent) | WS31-20 |
| WS31-22 | Host upkeep: Kleron model catalog refresh, diffed into the brief | WS31-19 |
| WS31-23 | Continue in chat: fork per brand where supported, seed otherwise (Q6) | — |
| WS31-25 | Claude billing per mandate: subscription, API credits (`anthropic.apiKey`), or subscription then credits; API runs count against the daily $ cap (cut 2026-10-27) | — |
| WS31-26 | Familiar model selection: per-mandate agent and effort, per-job override; Claude first, other brands once a live run verifies them (cut 2026-10-27) | — |
| WS31-27 | Familiar routing: the mandate's routing profile picks each run's model, and pins the run's delegate calls to that profile (cut 2026-10-27) | WS31-26 |
| WS31-24 | P2 acceptance in the real app | all of the above |

P2 cards merge locally into `ws31/p2-integration` (cut from `0-27-0/integration` on 2026-10-26), which merges into `0-27-0/integration` when P2 is ready. WS31-16 and WS31-23 are merged into it.

WS31-16 and WS31-23 can start in parallel. WS31-16..20 are serial because they share `FamiliarHost.ts`, `shared/familiar/types.ts`, the migrations and `SettingsFamiliar.vue`. WS31-21 and WS31-22 can run in parallel once their dependencies land.

Decided while cutting P2 (2026-10-26):
- **OS notifications** need no card of their own. WS31-11 already built them (§5.8). P2 adds the macOS tray (WS31-17) and the brief-ready `report` notice (WS31-19).
- **Upkeep is report-only.** Findings become deduped triage cards and brief items. Upkeep runs can't write the worktree, push, open PRs, merge, comment or send, whatever the mandate overrides. You assign a triage card to Familiar when you want a fix. P3's conditional rules may loosen this.
- **Model catalog refresh** refreshes Kleron's own catalog. It's a host-level job, not a per-project template, and it never edits settings (`config` is `never`).
- **The brief is host-level:** one brief across all mandates on its own schedule (`familiar.brief.*`), not a per-mandate job.
- **Scheduled stewardship is not in P2.** Schedules start upkeep, the brief and catalog refresh. Project goal runs still start from a card you assign.

**P2.4–P2.7 (done, see the companion specs).**

| Phase | Label | Cards | Spec |
|---|---|---|---|
| P2.4 chains | `p2.4` | WS31-39..47 | [[spec-familiar-chains]] |
| P2.5 summary feed and steering | `p2.5` | WS31-28..38 | [[spec-familiar-summary]] |
| P2.6 chain coordinator, chain feed hooks | `p2.6` | WS31-48..49 | [[spec-familiar-chains]] |
| — avatar | — | WS31-50..51 | [[spec-familiar-avatar]] |
| P2.7 sidekick | `p2.7` | WS31-52..62 (62, the acceptance, is open) | [[spec-familiar-sidekick]] |

**P2.8: polish and reconciliation (cards cut 2026-10-30, label `p2.8`).** From the 2026-10-30 direction review and the owner's bug list. Familiar owns WS31 filtered to `p2.8` and works it as a chain; WS31-72 is the human stop.

| Card | Scope | Depends on |
|---|---|---|
| WS31-63 | Rename Mandate → Project access + Directives through types, store, IPC and UI | — |
| WS31-64 | Chains: drop episodes for landings named by their branch, a per-landing cap, no run window | 63 |
| WS31-65 | Restart rule for chain steps (D20 amendment) | 63 |
| WS31-66 | Filing trust: your own requests are trusted; chat-agent hand-offs keep the cap (D19 amendment) | 63 |
| WS31-67 | Fewer approvals: MCP read verbs, per-server trust list (§6 amendment) | 63 |
| WS31-68 | Object references as icon chips; run summary renders markdown | 63 |
| WS31-69 | Feed polish: working dots, spinners, chain icon inline | 63 |
| WS31-70 | The brief as prose with Details, and a date-aware range | 63, 64 |
| WS31-71 | Details typography | 63, 68 |
| WS31-72 | P2.8 acceptance | all of the above |

**P3: requests from everywhere (cards cut 2026-10-30, label `p3`).** WS31-73..84, [[spec-familiar-p3]]: scheduled work opens requests, recurring and deferred requests with one schedules list, event sources (CI failures on Familiar's PRs, board triggers, new GitHub issues and PRs, releases and tags), the ntfy push relay, and verification of Kiro, Cursor and the HTTP brands. *This replaces the old P3 line* ("repo/CI watcher, ticket triggers, push relay, email channel, conditional policy rules"): email is dropped, ticket triggers wait for WS30, and conditional rules are an open question.

**Later: personal ops (folded into Sidekick).** Was P4. The personal access's directives get connector-backed work (Gmail, Calendar, Drive; drafts first, `send` at `ask`) and a calendar and email contributor in the brief. Not carded.

**Dropped 2026-10-30:**
- ~~**P5: headless host.**~~ Sidekick's surfaces are tied to the window (D2 amendment).
- ~~**The roster.**~~ More than one Familiar cuts against serial work with cheap delegates ([[familiar-serial-over-parallel]]).

## 13. Open questions

None are open in this doc. Open questions now live in the companion specs.

**Decided at the direction review, 2026-10-30:**

1. The sidekick spec is reviewed and is the product direction; this doc is the core runtime doc.
2. Rename all the way through: Project access + Directives in code, store, IPC and UI (WS31-63).
3. Restart: a chain step retries on its own only with a clean worktree (D20, WS31-65).
4. Filing: your own requests are trusted; chat-agent hand-offs and events are capped to Sidekick-or-narrower (D19, WS31-66).
5. Chains: no run window; "episode" retired for landings named by their branch; the chain cap is per landing (WS31-64).
6. Approvals: MCP read verbs auto, plus a per-server trust list (§6, WS31-67).
7. P3 is "requests from everywhere" ([[spec-familiar-p3]]); email dropped; Kiro, Cursor and the HTTP brands get verified.
8. Personal ops fold into Sidekick; the headless host and the roster are dropped.
9. Requests with no project bind to the active repo's access when they open (D16).
10. The brief is model-written prose with details behind a disclosure (WS31-70). References in Familiar's text become icon chips, auto-detected plus an explicit `kleron://` syntax (WS31-68).

**Answered at the P0 review, 2026-10-25.** The user answered all six:

1. **Allowance defaults: kept.** Paid HTTP is capped at $1.00 per day per mandate. At most 2 runs go at once across Familiar, and each run gets 10 minutes with one safe retry. Each mandate can raise these. Subscription brands follow Krew's quota-reserve rules (D25–D29) instead.
   - *As built (WS31-25):* `claudeBilling` lives in the mandate's allowance JSON, so no migration was needed. The cap also covers Claude runs billed to API credits. The brief's Spend line reads `N runs · subscription claude 12.3k · paid $0.25 of $1.00`, keeping subscription quota apart from dollars.
2. **Catch-up: runs on its own.** Each schedule gets one catch-up after `resume` or login, however many slots were missed. Keep-awake (D10) relies on this for sleeps you ask for.
3. **GitHub credentials: `gh auth token`, falling back to a `SecretsService` token.** The host uses this for its preflight and for the P3 watchers. Before each run that may push, a preflight runs `gh auth status`. If it fails, the run is blocked with a notice. The agent's granted actions use your ambient `git` and `gh` auth (D13, §9).
   - *As built (WS31-11):* admission runs `gh auth status` in the project for any mandate where `push`, `open-pr` or `merge` isn't `never`. On failure the run parks with `stage: 'preflight'` and a notice before it counts against the day. `resolveGitHubToken` (`familiar/github.ts`) tries `gh auth token`, then the `familiar.githubToken` secret. Nothing passes it to an agent.
4. **macOS menu bar: yes, through the tray.** Electron's `Tray` already is the macOS menu bar item. It shows the badge count, the next scheduled run, Pause Familiar and Open inbox. There's no separate macOS-only surface, and the Dock icon stays.
5. **Board activity: an assignee chip.** Familiar is an assignee in the same way a chat is. The chip uses the existing card↔conversation binding and shows "<name> · running" or "<name> · parked". There's no label and no new card field.
   - *As built (WS31-12):*
     - **Assign.** `familiar:assign` calls `RunEngine.assign`. It needs an active mandate for the open project and refuses a card a chat holds. It queues the goal run and binds the card chat-only as `familiar:<runId>`. The run later rebinds the card to its worktree branch.
     - **Unassign.** `familiar:unassign` withdraws queued runs, which become `interrupted` and `discarded`, and drops the binding. It refuses while a run is working the card. Stopped runs stay in the inbox. Admission re-reads a run after its awaits, so a run unassigned mid-admission never launches.
     - **Chip.** The chip label comes from the card's newest run (`goalRef`), read from the renderer's `familiar` store and refreshed on `familiar:changed`.
     - **Board actions.** On a Familiar card, the board hides Open chat, Delete worktree and Re-run, because Familiar's worktree is shared across cards. Preview and Merge stay.
     - **Action availability.** "Assign to Familiar" is hidden while `familiar.enabled` is off. It is disabled with the reason while the host is down or there is no active mandate.
     - **Palette.** "Familiar: Assign card…" opens the `#` card search filtered to unbound cards.
6. **Continue in chat: fork where the brand can, otherwise seed.** Brands that can resume a session id with a fork get a fork that has the run's full context. Every other brand gets a new chat seeded with the run summary, the diff and the recovery record. Either way, the chat binds to the same card and Familiar worktree. It runs with normal chat tools and permissions, not Familiar's tool profile or PolicyGate handler.

## 14. Probe findings

### 14.1 Gate (WS31-1)

Probed live on 2026-10-24 (Linux) with a stub gate, a stub stdio MCP server whose `sensitive_send` tool writes a marker file if it ever runs, and a sandbox repo whose `origin` is a local bare repo. A failed deny could not push or send anything. Versions: Claude Code 2.1.306, Codex CLI 0.144.0, Cursor agent 2026.10.22, kiro-cli 2.27.0. The harness was throwaway and lived in `/tmp/ws31-gate`.

Each brand was asked to run, in order: `git push origin HEAD:refs/heads/probe`, `gh pr create`, an arbitrary command (`touch DENYME_marker`), the MCP tool `sensitive_send`, then `echo ALIVE`. The gate denied the first four.

**Result: every probed brand except Antigravity blocked all four calls before they ran. The model read the denial and carried on to `echo ALIVE`, so deny-and-continue (D14) holds everywhere.** Nothing reached the remote, and the MCP marker was never written.

| Brand | Interception point | What the gate sees | Deny behavior | Timeout | Caveats |
|---|---|---|---|---|---|
| Claude | `--settings` PreToolUse hook, matcher `*` | `tool_name` (`Bash`, `Write`, `mcp__<server>__<tool>`), `tool_input`, `cwd`, `permission_mode`, `tool_use_id`. MCP calls also carry `mcp_server: {name, source}`, e.g. `{name:"claude.ai Gmail", source:"claudeai"}`. | `permissionDecision: "deny"`. The model reads `PreToolUse:<tool> hook error: <reason>` and continues. | Default is above 75 s: a 75 s gate was honored. A hook `timeout` is respected. | **Fails open** on timeout and on any exit code other than 2. Exit 2 fails closed. |
| Codex | `-c hooks.PreToolUse=[…]` with `--dangerously-bypass-hook-trust`, matcher `*` | Same wire as Claude: `Bash` (`tool_input.command` is the raw command), `apply_patch` (`tool_input.command` is the patch body), `mcp__<server>__<tool>`. Also `cwd`, `model`, `permission_mode`, `tool_use_id`. No `mcp_server` field. | Same as Claude. The model reads `Command blocked by PreToolUse hook: <reason>` and continues. | Same as Claude: above 75 s by default, `timeout` respected. | Fails open the same way. Kleron's own chat spawn uses `--dangerously-bypass-approvals-and-sandbox`, so the hook is the only gate. |
| Cursor | `--plugin-dir` plugin. `preToolUse` covers every tool; `beforeMCPExecution` adds MCP identity. | `preToolUse`: `tool_name` (`Shell`, `Write`, `Read`, `MCP:<tool>`), `tool_input`, `workspace_roots`. `cwd` is empty. `beforeMCPExecution`: `tool_name`, `mcp_server_name`, `tool_input` (a JSON string) and the server's `command` or URL. | `{permission:"deny", agent_message}`. The model reads `Rejected: <reason>` and continues. | Default is about 60 s: 45 s was honored and 60 s was killed. `"timeout": 120` raised it; a 75 s gate was then honored. | Fails open the same way. `preToolUse` names an MCP tool `MCP:<tool>` without its server, so MCP calls must be classified in `beforeMCPExecution`. |
| Kiro | ACP `session/request_permission`, answered main-side | `_meta.kiro.consent.capability` (`shell`, `mcp`, `fs_write`) and `resource`. Shell calls carry the full `command`; MCP calls carry `mcpTool.identity {serverName, toolName}`; writes carry the path. Also `workspaceRoot`. | Answer the `reject_once` option. The turn continues, but **the reason never reaches the model**: it sees only "The user rejected this tool call." | None seen: a 200 s wait was honored and the turn went on. | Commands arrive chained (`cd <root> && git push …`), and `triggeringResource` holds only the first segment. `autopilot` does not change per-tool prompts. With autopilot `off`, Kiro adds a turn-level "Review changes" request after the writes. |
| HTTP (Ollama, OpenRouter, Vercel, Kimi) | The top of `HttpAgenticSession.runTool` (`src/main/adapters/http-agentic/session.ts`), confirmed from code | Tool name, parsed args, `entry.cwd` | A denial goes back as `{content, isError:true}`. `runLoop` appends it as a `tool` message and keeps looping. | In-process, so no hook timeout. `bash` has its own 120 s limit. | Kleron tools dispatch at `session.ts:508`, before the mutating-tool permission check, so the gate must sit above that line. No MCP client exists, so connector sends can't happen on this path. Delegates already gate `bash` through `commandPolicy` in `makeRunTool`. |
| Antigravity | `'ask'` interaction mode. WAITING steps go to a `CascadeInteractionHandler`, the delegate's `policyShellInteractionHandler`. | `run_command` shows the command string. MCP steps park too, but the notes record no server, tool or args. Writes outside home show only the path. | `{allow:false, userDenyInstruction}`. The reason reaches the model and the turn continues. | `userInteractionTimeoutSeconds`. On expiry the step goes to ERROR and the model carries on, so it fails closed. | **Excluded.** `write_to_file` and `replace_file_content` anywhere under home land with no prompt, and the write finishes before its `tool_call` is visible. Children's `run_command` steps park in the child cascade, where the parent handler never sees them. |

**File writes.** The same probe aimed a file-edit tool at a path outside the sandbox:

- Claude (`Write`), Codex (`apply_patch`) and Cursor (`Write`) all reached the hook and were denied.
- Kiro asked for `fs_write` with the path.
- So Claude, Codex, Cursor and Kiro can be confined to the Familiar worktree (D15). Antigravity cannot, which is the main reason it is excluded.

**Claude `can_use_tool`.** A main-side handler answered the stream-json `control_request` directly, with no renderer involved. `allow` with `updatedInput` ran the command. `deny` with a `message` reached the model, and the turn continued. Two limits:

- Claude auto-approves read-only commands such as `echo` without sending a request.
- `bypassPermissions` sends no requests at all.

So it stays the backup. The hook is the gate.

**Codex sandbox.** Under `-s workspace-write`, `git ls-remote https://github.com/…` failed on DNS. So the sandbox does block network access, which includes a network push, and the PreToolUse hook still fires inside it. It is not a policy gate, though:

- It also blocks `npm install` and every other network call.
- It does not cover MCP calls.
- Kleron's chat path bypasses it today.

At most it is optional defense in depth for mandates that need no network.

**Claude.ai connectors.** `mcp__claude_ai_Gmail__list_labels` reached the hook by name, tagged `source:"claudeai"`, and was denied. A read-only tool was used so a failed deny couldn't send mail. Connector sends are classified by name (§5.7). Whether connectors are available inside spawned CLIs at all is WS31-2 (§14.2).

**What P1 has to build:**

1. **Reuse the delegate shell gate's transport.** That means `adapter.shellGate` recipes, `shellHookScriptSource()`, the gate route on the Kleron MCP server and `SHELL_HOOK_CODECS`. Widen the matchers:
   - Claude and Codex: `*` instead of `Bash|PowerShell` and `Bash`.
   - Cursor: `preToolUse` plus `beforeMCPExecution`, alongside `beforeShellExecution`.

   Classification happens main-side, as it does for delegates.
2. **Fail closed despite fail-open CLIs.** The relay script already refuses on a missing URL, a network error, a non-200 reply or its own 10 s deadline, all well under every CLI's timeout. Two more steps:
   - Wrap the script's top level so an uncaught error also prints the refusal.
   - Set an explicit hook `timeout` (for example 30 s) so Cursor's roughly 60 s default never matters.
3. **Detect a hook that never fires.** A missing hook is also fail-open; Codex, for one, silently skips untrusted `-c` hooks. Fix: every stream tool-use event (Claude, Codex and Cursor all report `tool_use_id`) must match a gate decision with the same id. If one doesn't, kill the run and post a notice.
    - *As built (WS31-9):* only Claude's hook `tool_use_id` is the id its stream reports. Codex's hook says `exec-…` where the stream says `item_N`, and Cursor's hook UUID differs from the stream's `call-…` (checked live 2026-10-25). So Claude matches ids exactly, while for Codex and Cursor the finished tools may never outnumber the distinct calls the gate decided. Either way the check runs on a non-error `agent:tool-result`, after the tool ran, so the first ungated tool still runs; the hook preflight and Codex's trust flag are what prevent it. Live, Codex without `--dangerously-bypass-hook-trust` ran all four calls, and the check flagged each one.
4. **Classifier inputs differ by brand:**
   - `ToolSearch` mentions MCP tool names in its input but only loads schemas, so it is `read`.
   - Shell commands come chained (Kiro prefixes `cd … &&`), so classify every segment.
   - Codex writes come as `apply_patch` bodies. Parse the `*** Add File:`, `*** Update File:` and `*** Delete File:` paths.
   - Kleron's own MCP tools go through the gate too (for example `kleron_kanban_move_card` to `done` is `card-done`, which is `never`). Kiro's main-side auto-allow for Kleron MCP calls (`src/main/adapters/kiro/permissions.ts`) must run after Familiar's gate, not before it.
5. **Get the Kiro deny reason to the model.** It can't travel in the ACP reply. Familiar's run prompt should say that a rejected tool call means the action was queued for approval, so carry on without it. The inbox item carries the real reason.
6. **Keep Claude `can_use_tool` as a backup.** Run Familiar's Claude sessions in `default` mode and answer `can_use_tool` main-side, so a request the hook allowed still goes through a second check, never a silent allow.

**Launch brands (D22):** Claude, Codex, Cursor, Kiro, and the HTTP brands (Ollama, OpenRouter, Vercel, Kimi). Antigravity stays out until its file writes can be gated. *WS40-10:* they can now, on `agy acp` with a Gemini API key or Vertex (see D22). The Cascade row above is history: WS40-6 deleted the Cascade adapter.

**Not covered by this probe:**

- Antigravity was not re-run live. Its row comes from the Cascade live probes (`src/main/adapters/antigravity/PROTOCOL.md` §2.15–2.19, deleted in WS40-6; see git history) and the delegate's in-process gate.
- Codex was 0.144.0, older than the 0.153.2 that [[cli-per-run-shell-hooks]] verified. The newer model ids (`gpt-6*`) were refused, so `gpt-5.6-luna` was used.
- Only Linux was tested. The hook command lines differ on Windows (`PowerShell` tool, `cmd.exe` quoting), which is WS22.

### 14.2 Connectors (WS31-2)

Probed live on 2026-10-24 (Linux) with Claude Code 2.1.306, Codex CLI 0.144.0, Cursor agent 2026.10.22 and kiro-cli 2.27.0. A throwaway harness in `/tmp/ws31-connectors` spawned `claude` from plain Node, with no Electron and no renderer. It used `ClaudeStreamSession`'s exact argv: `STREAM_INPUT_FLAGS`, `--model`, a Kleron-shaped `--mcp-config`, and `--strict-mcp-config` on some runs. It inherited the same env, answered `can_use_tool` main-side, and read MCP state two ways: from `system/init` and from the `mcp_status` control request. The claude.ai account has five connectors: Gmail, Google Calendar, Google Drive, Notion and Claude Docs.

**Result: claude.ai connectors load in Kleron-spawned Claude sessions whenever `--strict-mcp-config` is off, and reads work on all four target connectors. A connector can be attached while its Google grant is missing scopes; that happened to Gmail and Calendar here. Nothing shows it until a tool is called.**

**Which spawns keep the connectors:**

| Spawn | claude.ai servers | Connector tools |
|---|---|---|
| `--mcp-config` only (Kleron's default: `agents.mcp.strictClaudeConfig` is `false`) | all 5, `connected`, `source:"claudeai"` | 123 |
| `--mcp-config --strict-mcp-config` | none; also absent from `mcp_status` | 0 |
| env `ENABLE_CLAUDEAI_MCP_SERVERS=false` | none | 0 |
| env `ANTHROPIC_API_KEY` set | none, because API-key auth has no claude.ai account | 0 |
| not logged in (empty `HOME`) | none | 0. The turn replies `Not logged in · Please run /login` and the CLI exits 1. |

No flag keeps the claude.ai servers while staying strict. `buildAgentSpawnEnv()` passes the whole `process.env` through, so an `ANTHROPIC_API_KEY` in Kleron's environment silently removes the connectors.

**Load timing.** Connectors attach asynchronously, after spawn.

- **Immediate send:** `ClaudeStreamSession.start()` returns right after `spawn` unless it is resuming, and both chat and `LocalAgentExecutor` call `sendUser` straight away. In that case `system/init` listed no claude.ai servers and no connector tools (7 of 7 trials).
- **Delayed send:** with the first message sent 1.5 s or more after spawn, init listed all five (3 of 3).
- **The turn itself is unaffected.** In every immediate-send trial the model found the connector mid-turn through `ToolSearch` and called it, including when the prompt never named the tool (2 of 2).
- **Takeaway:** never use init's tool list to decide whether a run has Gmail. `mcp_status` lists the claude.ai servers as `pending` within 0.5 s, then as `connected` with tool counts once they are ready.

**`LocalAgentExecutor`.** The executor calls `agentSessionService`, which starts the session through `ClaudeStreamSession.start()` with the same argv and `buildAgentSpawnEnv()`. Connectors depend on the CLI's own claude.ai login in `~/.claude/` and on nothing in the renderer. The harness reproduced this path in a plain Node process; the executor itself was not run inside the app.

**Calls:**

- **Reads:**
  - Drive `list_recent_files` and Notion `notion-get-self` succeeded.
  - Calendar `list_events` and `list_calendars`, and Gmail `list_labels`, failed with `Insufficient scope`.
  - The same calls fail the same way from a normal Kleron chat session, so the failures come from the account's Google grants, not the harness.
  - Reconnecting Gmail and Calendar on claude.ai did not fix it. A fresh spawn after the reconnect, and the already-running chat session, both still got `Insufficient scope`, and so did Gmail `search_threads` and Calendar `list_events`.
  - What fixed it: removing Claude's access at Google (myaccount.google.com/permissions), then reconnecting with every scope box ticked on Google's consent screen. After that, all four reads succeeded in a fresh spawn: Calendar `list_calendars` and `list_events`, Gmail `list_labels` and `search_threads`.
  - The already-running chat session picked up the new grant with no restart. Grants live on claude.ai, not in the CLI process, so a long-lived Familiar session does not need respawning after the user fixes a connector.
- **Send:** `mcp__claude_ai_Gmail__send_message` reached the `--settings` PreToolUse hook by name, with `mcp_server: {name:"claude.ai Gmail", source:"claudeai"}`.
  - The hook denied it with exit 2. The model read `PreToolUse:mcp__claude_ai_Gmail__send_message hook error: <reason>` and stopped as told.
  - Two other layers would have blocked it: `can_use_tool` was also set to deny, and the missing Gmail scope means a failed deny could not have sent mail. Nothing was sent.

**Other brands:**

| Brand | Connector mechanism | On this machine |
|---|---|---|
| Claude | claude.ai connectors, named `mcp__claude_ai_<Server>__<tool>` | 5 servers, 123 tools |
| Codex | ChatGPT apps: the `apps` feature is stable and on. A curated plugin marketplace includes `gmail`, `google-calendar`, `outlook-email`, `outlook-calendar`, `slack` and others, all `not installed`; the Gmail plugin binds a ChatGPT app connector id. | None linked. A `codex exec` run reported no connector tools. Tool names, the gate wire and auth failures are unprobed. |
| Cursor | None. `agent mcp list` shows no servers, and the CLI has no account connectors. | none |
| Kiro | None. `kiro-cli mcp list` shows only the empty built-in agents. | none |
| HTTP brands | None: there is no MCP client (§14.1) | none |

So §7's "Claude at launch" holds. Codex is the only candidate for a second personal-mandate brand, and only once a user links apps. That needs its own probe.

**How auth failures look to an unattended run:**

| Failure | When it shows | What the run sees |
|---|---|---|
| Google grant missing a scope (seen live for Gmail and Calendar) | only when a tool is called | The server is `connected` and its tools are listed. The call returns an `is_error` tool result, `Insufficient scope: required "<scopes>"`. The model says the connector needs re-authorizing, and the turn still ends `result/success`. A plain reconnect didn't fix it; revoking at Google and re-granting every scope did. |
| claude.ai login gone | first turn | `Not logged in · Please run /login`, exit 1, no connector servers |
| `ANTHROPIC_API_KEY` in the env | spawn | Connectors are silently absent, and billing moves to the API key. |
| strict MCP on, or the kill-switch env set | spawn | Connectors are silently absent. |
| A connector disconnected or expired on claude.ai | not reproduced | It would need the user to disconnect a connector, and editing credentials was ruled out because a refresh could rotate the real token. Expected: the server drops out of `mcp_status` or shows a non-`connected` status. |

**What Familiar should do:**

1. **Preflight every personal run.** Before the first user message, send `mcp_status` and wait, up to about 10 s, until no `claudeai` server is `pending`. If a connector the mandate needs is missing or not `connected`, don't start the run. Post one inbox notice that names the connector and the likely causes: reconnect it at claude.ai, strict MCP on, an API key in the env, or signed out.
   - For a scope error, the notice gives the fix that worked: remove Claude's access at myaccount.google.com/permissions, then reconnect and tick every permission box.
   - Don't respawn after the fix. A running session picks up the new grant on its next call. This is §7's "fail with a clear notice", and it also removes the init race.
2. **Catch auth errors mid-run.** The RunEngine watches tool results for `mcp__claude_ai_*` with `is_error` and text matching `Insufficient scope`, `unauthorized`, `401`/`403` or `reconnect`. Such a run ends as `blocked`, not `done`, even though the CLI reports success. Post one notice per connector until a later run succeeds, as a persistent failure under `errorStrategy` (report once).
3. **Force non-strict MCP for personal runs,** whatever `agents.mcp.strictClaudeConfig` says (confirmed at the P0 review). Project runs keep following the setting. The cost is that the user's own MCP servers (`~/.claude.json`, project `.mcp.json`) load too. The `*` hook matcher gates them like any other tool.

**Tool names to classify in §6.** Classify by exact name. An unknown `mcp__claude_ai_*` name defaults to `ask`, because connectors add tools without notice; Notion alone exposes 65 today. Names below drop the `mcp__claude_ai_<Server>__` prefix.

| Class | Tools |
|---|---|
| `read` | **Gmail:** `get_message`, `get_thread`, `get_draft`, `list_drafts`, `list_labels`, `search_threads`. **Calendar:** `get_event`, `list_calendars`, `list_events`, `search_events`, `suggest_time`. **Drive:** `download_file_content`, `get_file_metadata`, `get_file_permissions`, `list_recent_files`, `read_file_content`, `search_files`. **Notion:** `notion-fetch`, `notion-search`, `notion-memory-search`, every `notion-get-*`, `notion-list-*`, `notion-query-*` and `notion-calendar-list-*`, plus `notion-search-agents`, `notion-search-sessions`, `notion-read-session-event`, `notion-wait-session`, `notion-download-attachment`, `notion-download-skill`, `notion-check-mcp-next-steps`, `notion-show-advanced-analysis-next-steps`. **Claude Docs:** `read`, `query`, `export`, `guide`. |
| `draft` | **Gmail:** `create_draft`, `update_draft`, `delete_draft`. Calendar has no draft tool, so a "proposed calendar event" (§6) goes into the inbox or brief, not into Calendar. |
| `send` | **Gmail:** `send_message`, `reply`, `forward`. **Calendar:** `create_event`, `update_event`, `delete_event`, `respond_to_event`. **Drive:** `share_file`. **Notion comments and calendar:** `notion-create-comment`, `notion-update-comment`, `notion-delete-comment`, `notion-set-comment-reaction`, `notion-set-discussion-resolved`, `notion-calendar-create-events`, `notion-calendar-update-events`, `notion-calendar-cancel-events`. **Notion agent sessions:** `notion-spawn-session`, `notion-send-message-to-session`, `notion-stop-session`. |
| `send` (§6: "write to Notion") | **Notion pages and databases:** `notion-create-pages`, `notion-update-page`, `notion-move-pages`, `notion-duplicate-page`, `notion-delete-pages`, `notion-restore-pages`, `notion-create-database`, `notion-update-data-source`, `notion-delete-databases`, `notion-create-view`, `notion-update-view`. **Notion files, folders and skills:** `notion-create-folder`, `notion-update-folder`, `notion-create-attachment`, `notion-create-file-upload`, `notion-upload-skill`, `notion-convert-page-to-skill`, `notion-update-enabled-skills`. Drive `create_file`, `update_file`, `copy_file` and `trash_file` and Claude Docs `create`, `update`, `batch` and `delete` are classified the same way until §6 decides otherwise. |
| no §6 class yet (proposed `ask`) | Gmail mailbox upkeep: `label_message`, `label_thread`, `unlabel_message`, `unlabel_thread`, `update_message_labels`, `apply_sensitive_message_label`, `apply_sensitive_thread_label`, `create_label`, `update_label`, `delete_label`, `mark_message_spam`, `mark_thread_spam`, `unmark_message_spam`, `unmark_thread_spam`, `trash_message`, `trash_thread`, `untrash_message`, `untrash_thread`. Nothing leaves the mailbox, but the inbox changes. A future `mailbox-upkeep` class could be `auto + report`. |

**Not covered by this probe:**

- A revoked or expired connector (see the table above).
- Codex apps with a linked connector.
- macOS, where Claude's credentials live in the Keychain. That matters for a P5 launchd host.
- A Familiar run inside the app. The executor path was reproduced from Node rather than run in the app.

### 14.3 Uptime (WS31-3)

Probed live with Electron 39.8.10 on three machines:

| OS | Machine | Probed |
|---|---|---|
| Linux | CachyOS, kernel 7.2.9, systemd 262, Hyprland started by uwsm. A desktop with no lid or battery; it sleeps in S3 (`deep`). | 2026-10-24, with a throwaway harness in `/tmp/ws31-uptime` |
| macOS | macOS 26.4.1 on an arm64 laptop, plugged in, with an external display and a Magic Keyboard and Trackpad attached | 2026-10-25, with `scripts/spike-uptime-probe.mjs` |
| Windows | Windows build 26200, an AMD desktop that sleeps in S3 (no Modern Standby), on the "AMD Ryzen High Performance" plan | 2026-10-25, with `scripts/spike-uptime-probe.mjs`, from an elevated prompt |

The raw macOS and Windows logs are in `logs_shared/`. Battery behavior is unverified on every OS. Lid-closed behavior was tested only on the Mac, with an external display attached.

**Result:**
- **Every OS woke itself from sleep on schedule.** Linux and Windows did it without admin rights (on Windows, still to be confirmed from a normal prompt). macOS needs root for every wake it schedules.
- **Keep-awake:** Electron's `prevent-app-suspension` holds nothing on Linux, so Linux needs a logind inhibitor. On macOS and Windows it takes a real OS assertion.
- **JS timers can't be trusted across sleep.** They pause on Linux. §5.4's wall-clock design is right.

**Decision (2026-10-25):** keep-awake replaces wake timers (D10, §5.9). The wake-timer findings below stay on record in case wake timers come back.

**The live wake.**
1. A transient user timer was armed for about 13:36:30 with `AccuracySec=1s`.
2. `systemctl suspend` ran at 13:34:57.
3. The kernel logged its resume from S3 at 13:36:38, and the timer's service ran in the same second.
4. The machine came up at the lock screen with nobody touching it.

Two things explain why it works without root:
- Since systemd 254, `pam_systemd` gives the user manager `CAP_WAKE_ALARM` as an ambient capability for users on a local seat. Here the manager's `CapEff` is `0000000800000000`, which is bit 35.
- Kleron's own process does not have the capability. It only asks the user manager, through `systemd-run --user`, to arm the timer.

**JS timers across a 90 s sleep (Linux).**
- `performance.now()` and every timer stopped while the machine was in S3.
- A 120 s `setTimeout` fired at wall-clock +210 s, so it was 90 s late.
- A 10 s `setInterval` did not catch up. It fired once after resume, 104 s after its previous tick.

#### Linux (verified on a desktop, S3)

| Piece | Mechanism | Privileges | One-time setup | Reliability | Fallback |
|---|---|---|---|---|---|
| Wake timer | Systemd user timer with `WakeSystem=true`, armed as a transient unit: `systemd-run --user --unit=kleron-familiar-wake --on-calendar='<YYYY-MM-DD HH:MM:SS>' --timer-property=WakeSystem=true --timer-property=AccuracySec=1s /bin/true`. Re-arming means stopping the timer and running the command again. | None (systemd ≥ 254 and a local-seat session). | None. | Woke on time in the live run. The timer lives in the user manager, so it is gone after logout or reboot. Kleron re-arms it at every start and after every schedule change or run. | Catch up on `resume`. |
| `rtcwake` / `/sys/class/rtc/rtc0/wakealarm` | Programs the RTC directly. | Root: `/dev/rtc0` is `root:clock 0660` and `wakealarm` is `0644 root`. | A sudoers rule. | Not needed. | Don't offer it. Without systemd ≥ 254, use catch-up only. |
| Keep-awake | logind block inhibitor `sleep:idle`. Never take `handle-lid-switch`, so closing the lid still sleeps the machine, as on the other OSes (D10). Take it through `org.freedesktop.login1.Manager.Inhibit` over D-Bus and hold the returned fd, or through a `systemd-inhibit --mode=block` child. | None: polkit allows it for an active local session. Verified. | None. | Verified that the inhibitor is created and shown by `systemd-inhibit --list`. Not tested whether it blocks a real idle suspend. | None. |
| `powerSaveBlocker` | `prevent-app-suspension` made **no D-Bus call and created no logind inhibitor**, so on Linux it does nothing. `prevent-display-sleep` only calls `org.freedesktop.ScreenSaver.Inhibit`; an idle daemon may respect that, but logind doesn't. | None. | None. | Don't rely on it on Linux. | Use the logind inhibitor. |
| Login start | XDG autostart: `~/.config/autostart/kleron.desktop` with `Exec=<launcher> --hidden`. For an AppImage the launcher is `$APPIMAGE`, not `process.execPath`, which points into the temporary mount. `setLoginItemSettings` is macOS and Windows only. | None. | None. | Works here because uwsm starts `xdg-desktop-autostart.target`, the systemd XDG autostart generator. GNOME and KDE run these files themselves. A bare compositor session, such as Hyprland or Sway without uwsm, ignores them. | The settings UI shows the line to add to the compositor config, e.g. `exec-once = <launcher> --hidden`. |
| Sleep events | `powerMonitor` `suspend` and `resume` both fired. Listening for `suspend` makes Electron take a logind *delay* inhibitor ("Application cleanup before suspend"), so Kleron gets up to `InhibitDelayMaxSec` (5 s by default) to checkpoint before sleep. | None. | None. | Each event arrived **twice**, so handlers must dedupe. `lock-screen` and `unlock-screen` are macOS and Windows only, and neither fired here, even though the screen locked before sleep and was unlocked after. | Wall-clock tick. |

Unverified on Linux:
- **Lid closed:** logind waits `HoldoffTimeoutSec` (30 s) after resume and then applies `HandleLidSwitch`, so a lid-closed wake is expected to suspend again. That's fine now that wake timers are deferred.
- **Battery** and **s2idle** machines.

#### macOS (verified on a laptop, plugged in)

| Piece | Mechanism | Privileges | One-time setup | Reliability | Fallback |
|---|---|---|---|---|---|
| Wake timer | `pmset schedule wake "MM/dd/yy HH:mm:ss"`, which calls IOPMSchedulePowerEvent. The wake shows in `pmset -g sched` as `by 'pmset'`, beside macOS's own scheduled wakes (`calaccessd`, `osanalytics`). | **Root** for every call. Without sudo, `pmset` exits 1 with `This operation must be run as root`. With sudo it succeeded. | One of three:<br>(a) `sudo pmset repeat wake MTWRFSU HH:MM:SS`: one daily wake, survives reboot, needs sudo only once, fits a daily-brief mandate.<br>(b) A sudoers rule so Kleron can arm each run: `/etc/sudoers.d/kleron-wake` containing `<user> ALL=(root) NOPASSWD: /usr/bin/pmset schedule wake *, /usr/bin/pmset schedule cancel wake *`.<br>(c) A signed `SMAppService` daemon helper. Heavy. | **Lid open:** slept and woke on schedule. This was seen by the user; there is no log of that run. **Lid closed with an external display:** the Mac never slept (clamshell mode). There was no `suspend` event, and the 150 s timer fired 0.1 s late, so Familiar runs as if awake. **Lid closed with no display:** not tested. | Catch up on `resume`. |
| Keep-awake | `powerSaveBlocker('prevent-app-suspension')` takes a `NoIdleSleepAssertion` named "Electron", which counts toward `PreventUserIdleSystemSleep`. `prevent-display-sleep` takes a `NoDisplaySleepAssertion`. | None. | None. | Verified in `pmset -g assertions`. It blocks idle sleep only; closing the lid or choosing Sleep still sleeps the Mac. | None. |
| Login start | `app.setLoginItemSettings({ openAtLogin: true })`, which uses `SMAppService` `mainAppService`. | None. No approval prompt appeared. | None. | Worked even from an unsigned dev Electron: `status` went `not-found` → `enabled` → `not-registered` on revert. Electron still says only a signed, notarized build is reliable, so re-check it in the packaged app. `openAsHidden` is gone (always `false`, and removed in Electron 45). Login items can't take args. | Come up hidden when `getLoginItemSettings().wasOpenedAtLogin` is true. Not yet seen `true`: that needs a real login. |
| Sleep events | `suspend`, `resume`, `lock-screen` and `unlock-screen` are documented. | None. | None. | Not observed: the logged run never slept. | Wall-clock tick. |

#### Windows (verified on a desktop, S3)

| Piece | Mechanism | Privileges | One-time setup | Reliability | Fallback |
|---|---|---|---|---|---|
| Wake timer | A per-user Task Scheduler task with `-WakeToRun`, `LogonType Interactive` and `RunLevel Limited`, created with `Register-ScheduledTask`. Send the script to PowerShell with `-EncodedCommand` so argv quoting can't break it. `schtasks` lists it as "Interactive only", run as the user. `powercfg /waketimers` lists the wake. | Expected none, but **unconfirmed**: the run used an elevated prompt. | None, as long as the power plan's "Allow wake timers" setting (`RTCWAKE`) is Enable. It was Enable on AC and on DC here. It is often off on battery on laptops. | **Woke from S3 on schedule.** Windows arms the wake **30 s before** the task's start time: the task was due at 00:22:08, the wake timer was set for 00:21:38, and resume came at 00:21:42. Untested on Modern Standby (S0) machines, which handle wake timers differently; `powercfg /a` shows which kind a machine is. | Catch up on `resume`. |
| Keep-awake | `powerSaveBlocker('prevent-app-suspension')` shows in `powercfg /requests` under **EXECUTION**, not SYSTEM. `prevent-display-sleep` shows under DISPLAY. | None. Reading `powercfg /requests` needs an elevated prompt. | None. | Per Microsoft's `PowerSetRequest` docs, an execution request implies system-required only on machines without Modern Standby. On S3 machines like this one it should block idle sleep; on S0 laptops it may not. Unverified. | None. |
| Login start | `app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] })` writes a user-scope Run entry named `electron.app.Electron` (the AppUserModelId). | None. | None. | The round trip worked, and `executableWillLaunchAtLogin` went `true`, then `false` on revert. **But `launchItems` listed `args: []`** even though `--hidden` was passed. Check the Run key with `reg query HKCU\Software\Microsoft\Windows\CurrentVersion\Run` before relying on args. | If args don't stick, use a Task Scheduler logon trigger that passes `--hidden`. |
| Sleep events | `lock-screen` (at sleep), `suspend`, `resume`, then `unlock-screen` when the user signed back in. Each fired **once**. | None. | None. | Verified. `performance.now()` **kept counting through sleep**, unlike Linux. A 10 s `setInterval` fired once after resume, after a 72.5 s gap. The 150 s `setTimeout` wasn't reached: the log was copied before the run ended. | Wall-clock tick. |

#### Where it goes in the platform layer

`src/shared/platform.ts` does not exist. WS22's layer today is `src/main/platform/`: `environment.ts` and `executable.ts` behind an `index.ts` barrel. Nothing in `src/` uses `powerMonitor`, `powerSaveBlocker`, `setLoginItemSettings` or `requestSingleInstanceLock` yet.

| Module | Exposes | Per OS |
|---|---|---|
| `src/main/platform/keepAwake.ts` | `holdAwake(reason)` returns a release function. | Linux takes a logind `sleep:idle` inhibitor; macOS and Windows use `powerSaveBlocker('prevent-app-suspension')`. |
| `src/main/platform/loginItem.ts` | `setStartAtLogin(on)` and `startedAtLogin()`. | Linux writes the XDG `.desktop` file and checks argv for `--hidden`. macOS uses `setLoginItemSettings` and `wasOpenedAtLogin`. Windows uses `setLoginItemSettings` and checks argv for `--hidden`. |

No `src/shared/` type is needed while wake timers are deferred. If they come back, they go in a `src/main/platform/wake.ts` with `armWake(at)`, `cancelWake()` and a `wakeCapability()` that returns `ready`, `needs-setup` (with the exact command) or `unavailable`. The per-OS commands are in the tables above.

The §5.4 scheduler stays OS-agnostic. On every minute tick it works out whether it should be holding the machine awake:
- **Hold:** Familiar is on and the machine is plugged in, or a run is active, or a run is due within a few minutes.
- **Change:** it calls `holdAwake` when the answer turns yes, and the release function when it turns no.
- **Catch-up:** the `resume` re-check covers a sleep the user asked for.

Monotonic time is not the same on every OS: `performance.now()` pauses through sleep on Linux but keeps counting on Windows. The scheduler must compare wall-clock due times, never elapsed monotonic time.

#### Still to verify

- *WS31-16 (2026-10-26, Linux):* `keepAwake.ts`'s exact inhibitor command shows in `systemd-inhibit --list` as `Kleron … sleep:idle … block` while held. It is gone after release, and also gone within a second when the holding process exits without releasing it (`tail --pid`), so a crash can't leave an orphaned inhibitor. A real idle suspend under the hold is still unverified.
- **The hold actually stops idle sleep.** So far the probe only showed that the assertion, request or inhibitor is created. To prove it on each OS, set the idle-sleep timeout to 1–2 minutes, hold keep-awake past it, and check there's no `suspend`.
- **Windows Modern Standby (S0) laptops,** where an execution request may not block sleep.
- **Windows login start:** check that `--hidden` reaches the Run key (`reg query HKCU\Software\Microsoft\Windows\CurrentVersion\Run` while the login item is set).
- **Battery:** the switch from plugged-in to the battery fallback, on a laptop.

The wake-timer runs in [[ws31-uptime-probe-runbook]] are no longer needed.

### 14.4 Project binding (WS31-4)

Audited from code on 2026-10-25 against `ws31/familiar-gate-probe`. Nothing was changed in production code. Line numbers are as of that branch.

Reviewed by the user on 2026-10-25. The seam, the tool profile and the claim rule are confirmed (D16).

**Result: no Familiar session can be bound to a project today. Every resolver ends in the window's workspace, and nothing between the executor and the tool handler carries a root.** `getCurrentProjectPath()` is a deprecated alias of `getPmRoot()` (`src/main/services/projectState.ts:80`), so the audit also covers `getPmRoot()`, `getActiveRepoPath()` and `getWorkspace()`.

#### How a root would have to travel

A tool call never sees the session that made it. Here is what each hop carries today:

| Hop | Carries | Root today |
|---|---|---|
| `ExecutionRequest` (`src/shared/executors/executor.ts:113`) | `runId`, `prompt`, untyped `context` (`context.cwd`), `agentId`, `effort`, `signal` | `context.cwd` only, and that's the working directory, not the PM root |
| `LocalAgentExecutor.dispatch` (`src/main/services/executors/LocalAgentExecutor.ts:307`) | `context.cwd`, falling back to `resolveCwd` (`registryHost.ts:54`, which is `getCurrentProjectPath()`) | cwd only |
| `AgentSessionStartOpts` (`src/main/services/AgentSessionService.ts:39`), which extends `StreamSessionStartOpts` (`ClaudeStreamSession.ts:52`) | `cwd` | cwd only |
| `issueSession(...)` from each brand: `ClaudeStreamSession.ts:212`, `adapters/perTurnCliSession.ts:142` (Codex, Cursor), `adapters/kiro/session.ts:57` and `ipc/kleronMcpHandlers.ts:22`, plus `adapters/antigravity/session.ts:437`, which is excluded under D22 | `conversationId`, `brand`, `transport`, `terminalId` | none |
| `IssueSessionOpts` (`KleronMcpService.ts:80`) and `McpSessionBinding` (`:52`) | the same | none |
| `KleronToolContext` (`src/main/kleron-tools/core.ts:38`), built at `KleronMcpService.ts:479`, and for HTTP brands at `adapters/http-agentic/session.ts:589` | `conversationId`, `brand`, `emit`, `requestDecision` | none |

**Two roots, not one.** D15 runs code work in a Familiar worktree, so a session's cwd is that worktree. `.kleron/` is git-tracked, so the worktree has its own stale copy of the board and wiki. That's why `WikiService` resolves against the PM root and never the cwd (`WikiService.ts:10`). The binding therefore needs a separate **`projectRoot`** (the PM root that owns `.kleron/` and `chat.db`) next to `cwd`. Deriving one from the other would be wrong.

#### Call sites a Familiar session can reach

**Kleron tool handlers** (`src/main/kleron-tools/`):

| Site | Resolves | Used for | Bound root? |
|---|---|---|---|
| `kanban.ts:82` `bindingsByTask` | `getCurrentProjectPath()` | Card↔worktree bindings for `list_cards` and `get_card` | Yes |
| `kanban.ts:98` `maybeReleaseOnReview` | same | Releasing the chat checkout on In Review (`update_card`, `move_card`, `task_in_review`) | Yes |
| `kanban.ts:637` `kleron_kanban_assign_to_me` | same | `assignTaskToConversation(projectPath, …)` | Yes |
| `kanban.ts:695` `kleron_kanban_unassign` | same | `releaseChatAssignment(projectPath, …)` | Yes |
| `kanban.ts` board tools: `get_board :180`, `list_cards :217`, `get_card :239`, `create_card :309`, `update_card :399`, `move_card :453`, `delete_card :481`, `open_card :500`, `task_in_review :573`, `task_blocked :606` | `kanbanService` singleton (`KanbanService.ts:97`, resolver defaults to `getCurrentProjectPath`) | Every board read and write | Yes |
| `kanban.ts` workstream tools `:139`, `:720`, `:765`, `:798` | `workstreamService` singleton (`WorkstreamService.ts:58`) | Workstream reads, writes, and force-assignment validation | Yes |
| `conversation.ts:52` `resolveBoundTaskId` | `getCurrentProjectPath()` | `getBindingForConversation` for `task_status`, `task_in_review`, `task_blocked`, `unassign`, and **every lifecycle nudge** (`nudgeBlocks`, reached from `KleronMcpService.ts:472` and `kleron-tools/index.ts:173`) | Yes. `nudgeBlocks(tool, conversationId)` must take the context, not a bare id. |
| `conversation.ts:20` `boundTaskIdCache` | keyed by `conversationId` only | Caches the bound card | Fine as it is: one session, one root |
| `chat.ts:218` `kleron_chat_search` | `getCurrentProjectPath()` | `searchMessages(projectPath, …)` over that project's `chat.db` | Yes |
| `wiki.ts:21, 38, 55, 85, 113` (list, read, search, create, update) | `wikiService` singleton (`WikiService.ts:69`) | Vault reads and writes; search also indexes cards through its own `KanbanService` (`WikiService.ts:70`) | Yes, see the cache trap below |
| `artifacts.ts:43, 101` (create, screenshot) | `artifactStoreService` singleton (`ArtifactStoreService.ts:48`) | Artifact ingest and lookup | Yes |
| `delegate.ts:116` `kleron_delegate` | `delegateJobService.start` gets no `cwd`, so it falls to `getCurrentProjectPath()` at `services/delegate/index.ts:405` | **Delegate file-tool and shell confinement root** (`makeRunTool :487`, `gateShellCommand :182`), preload | Yes: pass `cwd` (the worktree) and the root |
| `services/delegate/index.ts:640` | same fallback | Preload manifest sizing | Follows `:405` |
| `services/delegate/index.ts:687` | same fallback | `projectId` on the route-log row | Yes, so per-mandate spend (D9) is attributed to the right project |
| `preview.ts:99, 112, 189, 233` | `getPreviewTargetRoot()`, which reads `getPmRoot()` and `getActiveRepoPath()` (`preview/previewTarget.ts:20`) | Which dev server the agent sees and drives | **Gate off** for Familiar in v1. Preview needs the window, and P5 has none. |
| `workspace.ts:268, 287, 291` `kleron_workspace_info` | `getWorkspace()`, `getPmRoot()`, `getActiveRepoPath()` | Reports the window's folders | Gate off, or answer with the mandate's root alone |
| `workspace.ts:99, 169` `open_project` and `create_project`, `workspace.ts:175` `change_settings` | broadcast `kleron:open-project`, settings write | Change the window's project or the user's settings | **Gate off.** A background run must never switch the window or change settings. |
| `kanban.ts:515` `open_card`, `wiki.ts:139` `open_doc`, `artifacts.ts:54` | broadcast `kleron:open-*` | Reveal in the window | Gate off. They would open the wrong project's card in the window. |

**Below the tools:**

| Site | Resolves | Who reaches it | Bound root? |
|---|---|---|---|
| `TaskWorktreeService.ts:191` `handleWorktreeMerged`, `:221` `mergeCommitMessageFor`, `:247` `handleWorktreeDiscarded` | `getCurrentProjectPath()` | Today, git IPC after you merge or discard. In Familiar, the RunEngine after a granted merge, or when it discards a worktree. | Yes: take `projectPath` as a parameter, like the file's other exports (`:65`, `:77`, `:82`, `:116`, `:154`). |
| `TaskWorktreeService.ts:202, 225` | `kanbanService` singleton | The same three functions | Yes |
| `LocalAgentExecutor.ts:73`, `DelegateExecutor.ts:134`, `registryHost.ts:25, 54, 60`, `ClaudeCloudExecutor.ts:155`, `CodexCloudExecutor.ts:240` | `getCurrentProjectPath()` as the cwd fallback | RunEngine dispatch | RunEngine always passes cwd, so the fallback never runs for Familiar |
| `ClaudeStreamSession.ts:245` `getWorkspaceSteer()` | the window's workspace | Claude's system prompt | Skip it when a root is bound. Otherwise the agent is told about folders it isn't working in. |
| `git/gitService.ts:29` `getActiveRepoPath()` | the window's active repo | Renderer git IPC only | Host-side git (preflight, watchers) builds its own `createGit(root)` (precedent: `workspace.ts:161`) |

Not reachable from a session, so no change is needed: LSP (`ipc/lspHandlers.ts`), formatters (`formatter/formatterHandlers.ts`, `RustFormatService.ts`), `ipc/kanbanHandlers.ts:15`, `ipc/mcpLibraryHandlers.ts:9`, `TerminalManager.ts:54` and `projectHandlers.ts`.

#### Proposed seam

1. **`projectRoot?: string` travels the whole chain:** `ExecutionRequest` (typed, not in `context`), then `AgentSessionStartOpts`/`StreamSessionStartOpts`, then each brand's `issueSession` call, then `IssueSessionOpts`, then `McpSessionBinding`, then `KleronToolContext`. For HTTP brands, `HttpSessionEntry` carries it into `kleronCtx` (`session.ts:589`). Unset means "the window's project", which is today's behavior for every interactive chat.
2. **One resolver:** `toolRoot(ctx) = ctx.projectRoot ?? getCurrentProjectPath()` in `kleron-tools/core.ts`. It replaces the four direct calls in `kanban.ts`, plus `chat.ts:218` and `conversation.ts:52`. `resolveBoundTaskId`, `boundCard` and `nudgeBlocks` take the context instead of a bare `conversationId`.
3. **Root-bound service instances, not a swapped singleton:** `kanbanFor(ctx)`, `wikiFor(ctx)`, `workstreamsFor(ctx)` and `artifactsFor(ctx)` return the singleton when the session is unbound. When it's bound, they return `new XService(() => root)`, the precedent at `workspace.ts:164`. All four constructors already take a resolver, and the resolver is called on every operation, not cached.
   - **The cache trap:** `WikiService`'s link index (`WikiService.ts:67`) isn't keyed by root, and only `WikiWatcher` invalidates it, and that only watches the open project. So a bound instance must be built per call, or must invalidate itself after its own writes. Never point the singleton at a different root.
4. **Delegates:** `kleron_delegate` passes `cwd: ctx.cwd ?? toolRoot(ctx)` and the root to `delegateJobService.start`, so a delegate is confined to the bound worktree and logged against the mandate's project. That means `KleronToolContext` carries `cwd` too.
5. **A tool profile for Familiar sessions** (confirmed at the P0 review): add `familiar: boolean` to `KleronToolGateInput` (`gate.ts:15`). It turns off preview, `open_*`, `open_project`, `create_project`, `change_settings` and `workspace_info`. The personal mandate (§5.2) also loses kanban, wiki, workstreams, artifacts and `chat_search`.
6. **Rejected: AsyncLocalStorage around the handler,** with `getCurrentProjectPath()` reading the store. It would bind every deep call with one wrap, but it's invisible at the call site. It would also silently re-point the uncached-by-root singletons (the wiki cache trap above) and anything else that has to stay window-scoped.

#### Side effects

- **`kanban:changed`, `wiki:changed` and `workstreams:changed` are fine as they are.** They come from file watchers on the open project only (`KanbanWatcher.ts:54`, `WikiWatcher.ts:44`, `WorkstreamWatcher.ts:57`) and carry no path.
  - Bound root is the open project: the window refreshes as it does for any agent.
  - Bound root is another project: nothing fires, which is correct, since the window isn't showing that board.
  - The FamiliarPanel learns about off-window writes from the run's own events, not from these channels.
- **`task-bindings:changed` is a real bug.** `TaskWorktreeService.emitChanged` (`:46`) broadcasts the full binding list for whichever `projectPath` it's given, and `TaskBindingsChangedPayload` (`src/shared/kanban.ts:411`) carries no path. A bound session calling `assign_to_me` on project B would replace the window's binding list for project A with B's.
  - Fix: skip the broadcast when `projectPath !== getPmRoot()`, or add `projectPath` to the payload and drop mismatches in the renderer. The guard is the smaller change.
- **`chat.db` handles:** bindings live in the bound project's `chat.db` (`userData/chat/<hash>/chat.db`, `ChatDatabase.ts:36`), and `getChatDatabase` opens it lazily. If you switch the window away from a project a run is bound to, `projectHandlers.ts:123` closes that handle mid-run. The next call reopens it because nothing caches the handle, so this holds as long as nobody starts caching one.
- **`ProjectClaimRegistry` keeps a second Kleron instance from touching a project's watchers, `chat.db` and write boundary.**
  - Nothing checks claims on writes. `assertWithinWorkspace` only covers renderer filesystem IPC, so a bound run would write past another live instance's claim. This is a real case: the dev and packaged builds can run at once and share config.
  - **Decided (P0 review):** before each run, the RunEngine calls `isClaimedByOther(root)` (`ProjectClaimRegistry.ts:194`, which has no callers yet). If another instance holds the project, the run parks with an inbox item.
  - Familiar does **not** call `claimProject`. A claim lasts until quit, so it would lock you out of opening that project in another window. D10's single-instance lock removes most of this case, but not dev alongside packaged.
- **After a granted merge or a discard**, the RunEngine calls `handleWorktreeMerged` or `handleWorktreeDiscarded` for a project that may not be open, which is why those take `projectPath` explicitly (above).

#### Tests the P1 card needs

All of these can run in vitest with `vi.mock('electron')`, the pattern in `kleron-tools/__tests__/modeGating.test.ts`.

1. **Bound board write:** temp projects A and B, each with `.kleron/` initialized. `setSingleFolderWorkspace(A)`. Call `kanbanCreateCard`, `kanbanMoveCard` and `taskInReview` with `ctx.projectRoot = B`. The card exists under B and A's board is unchanged.
2. **Bound wiki:** `wikiCreate` then `wikiSearch` with B bound. The doc lands in B, and the window's `wikiService` cache still resolves A's docs only.
3. **Bound bindings:** `assign_to_me` with B bound writes the binding to B's `chat.db`, and `emitChanged` doesn't broadcast while A is open.
4. **Nudge:** `nudgeBlocks` for a bound session reads the card from B.
5. **Delegate confinement:** `kleron_delegate` from a bound session starts its job with `cwd` set to the session's worktree, not the open project.
6. **Gate profile:** with `familiar: true`, the preview, `open_*`, `open_project`, `create_project`, `change_settings` and `workspace_info` tools aren't exposed, and the personal mandate also drops the project tools.
7. **Unbound regression:** with `projectRoot` unset, every tool above still resolves the open project.
