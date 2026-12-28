---
title: 'Spec: Checks Handback'
created: '2026-12-21T22:38:27.163Z'
updated: '2026-12-27T00:01:16.734Z'
---
**Status:** Cut to board · **WS70** (`ws70/integration`, cut from `0-30-0/integration`) · 2026-12-26 (revised) · Source list: [[0-30-0-bugs-tweaks-part-2]] · Builds on [[spec-spec-to-ship]] (local CI core)

## Why

An agent moves its card to In Review, Kleron runs the checks, they fail, and the agent sometimes never hears about it. Agents also run the same checks in their own shell first, which costs time and tokens twice. Meanwhile, users have no live view in chat of what checks are running, no way to cancel a run from the UI, and clicking a checks chip drops them into a read-only Terminal tab with no run history.

## How it works today

`kleron_task_in_review` moves the card, starts `verifyFlow.start()` and returns at once, telling the agent to end its turn. A failure moves the card back to In Progress and is sent to the owning chat as a follow-up message. That path works, but these routes drop the result (all confirmed in the code; which one causes most of the reports isn't known):

| Route | What happens |
|---|---|
| **No binding** | A chat that moves an unassigned card with `kleron_kanban_move_card` or `kleron_kanban_update_card` has no owner on record. The user gets a toast; the agent gets nothing. |
| **Cancelled run** | A new run in the same folder cancels the current one (even before validating the new request), and `settle` returns silently. The card sits in In Review. |
| **Early release** | Any later write to a card in In Review — via MCP (`kanban.ts`) or UI (`kanbanHandlers.ts`) — calls `releaseCheckoutOnReview` and deletes the chat-only binding (without clearing `boundTaskIdCache`), so the next run finds no chat. |
| **Old squad job** | A finished squad job for the card outranks the chat working on it now. |

Additional gaps confirmed in the code:
- When checks can't start, only a toast appears; when `verifyFlow.start()` returns `null` (already running or squad-deferred), `kleron_task_in_review` ignores it and still reports checks as running.
- `kleron_task_status` never mentions checks.
- `KleronMcpService` drops the MCP SDK's per-request `AbortSignal`, so Kleron cannot tell when a client dropped an in-flight call.
- `CheckRunner.cancel` is not exposed over IPC; `SqliteCheckRunStore.recent` is not exposed over IPC; `CheckRun` carries no `conversationId`, `trigger`, or `cancelReason`; and `CheckRunChip` opens a polled read-only Terminal tab instead of a Checks panel.

## Decisions

| ID | Decision |
|---|---|
| **C1** | **No MCP events.** Results travel by tool result or by follow-up message. Both already work with every brand we run, and neither depends on a CLI acting on server notifications. |
| **C2** | **Fix all four routes**, and tell the owning chat when checks couldn't start. |
| **C3** | **Fast results come back in the same call.** `kleron_task_in_review` waits for the run, up to 45 seconds from the start of the call (measured before `gateOr`). Time spent waiting for the user's approval counts, because some CLIs drop a call after about 60 seconds. If less than ~5 seconds remain, don't wait. |
| **C4** | **Slow results arrive as the follow-up message**, as today. The tool returns the `runId`, says checks are still running, and tells the agent to end its turn. No polling loop: each poll costs a model call. |
| **C5** | **Exactly one delivery.** A result returned by the tool is not also sent as a message. Plumb the MCP request `AbortSignal` / disconnect state into `KleronToolContext` so if the call was dropped before the result was handed over, the follow-up message goes out. |
| **C6** | **`kleron_task_status` includes the card's latest run**: status, per-check results, and the digest on a failure. This is the safety net for anything missed (including closed spaces or unavailable renderer windows). |
| **C7** | **Block configured checks in the agent's shell**, only in chats bound to a card, only when the project has valid checks (`readChecks().status === 'ok'`). Fails open at both session startup and call time. |
| **C8** | **Checks UI surface in Chat.** When checks run for a conversation, surface a compact Checks card inline in the chat round and a live row in the chat waiting bar, showing in-flight/queued status, per-check passes/failures, a Cancel button, and a clickable Checks badge. |
| **C9** | **Dedicated `Checks` panel (`bottom`, all experience modes).** Clicking any checks badge (chat card, waiting bar, BottomBar `CheckRunChip`, Kanban card chip, or toast) opens/focuses the `Checks` panel (`defaultSlot: 'bottom'`, `minTier: 'lite'`, ungated) selected on that run. Shows active/queued runs and completed prior runs. Retires the read-only Terminal log tab path. |
| **C10** | **User cancel stays in In Review by default, with a kick-back option.** Cancelling a verify run leaves the card in `In Review` and notifies the owning chat; the user can optionally kick the card back to `In Progress` on cancel or from the cancelled run in the Checks panel. |
| **C11** | **Pushed live logs.** The Checks panel receives live check output via pushed log-chunk IPC events while subscribed to an active run (no polling, no IPC traffic when no panel is watching). |

## Fixes for the four routes & runner queue (C2, C10)

- **No binding:** pass the calling `conversationId` to `verifyFlow.start()` as the fallback owner when a tool moves the card. This routes the result; it does not assign the card.
- **Per-dir FIFO queue (no accidental cancellation):**
  - Validate the request (`selectChecks`) *before* enqueuing so an invalid call never disrupts an active run.
  - Card runs wait their turn for the folder instead of cancelling each other; `kleron_run_checks` and manual UI runs also wait their turn instead of cancelling an active run. Update `kleron_run_checks`'s tool description, which currently promises cancellation.
  - Add `'queued'` to `CheckRunStatus` and broadcast queued entries on `checks:run-changed` so the UI shows them and lets the user cancel them out of the queue.
  - When a queued verify run reaches the front of the queue, re-check that the card is still in `In Review`; if not, drop it silently as stale.
- **User cancellation (C10):**
  - Expose `CheckRunner.cancelById(runId)` (kills active process tree or removes queued run) and record `cancelReason: 'user' | 'superseded' | 'shutdown'` on `CheckRun`.
  - When `cancelReason === 'user'` on a verify run: leave the card in `In Review` by default and notify the owning chat that checks were cancelled by the user. Provide an explicit **Kick back to In Progress** option (e.g. secondary/split action on Cancel and an action button on the cancelled run in the Checks panel) that moves the card to `In Progress` and notifies the owning chat.
- **Early release:** while the project has checks (`verifyFlow.verifies(pmRoot)`), only a passing run releases the binding. Fix all four premature release sites (`kleron_kanban_update_card`, `kleron_kanban_move_card` in `src/main/kleron-tools/kanban.ts`, plus `kanban:updateCard` and `kanban:moveCard` in `src/main/ipc/kanbanHandlers.ts`) and invalidate `boundTaskIdCache` whenever a binding is released or unbound from the UI.
- **Old squad job:** prefer the current chat binding when it isn't the squad job's own chat.
- **`verifyFlow.start()` handle:** return an explicit handle (`started` / `joined` with run promise + `runId`, or `deferred` when waiting on a running squad job) instead of discarding `null`. Never wait 45s on a squad-deferred run.
- **Unavailable chat target:** a closed space, unmounted/reloading window, or deleted/archived chat still can't receive follow-up messages. Keep the toast, still bounce the card on failure, and leave the run persisted where C6 finds it.

## In-call delivery & task status (C3–C6)

- **MCP disconnect detection (C5):** pass the MCP SDK's `extra.signal` (and HTTP response close before `writableEnded`) through `registerKleronTool` into `KleronToolContext.signal`.
- **Single delivery coordination:** when `kleron_task_in_review` waits for a run handle, register an in-call claim for that `runId`.
  - If the run settles within the remaining 45s budget (measured from tool entry, before `gateOr`) and `!ctx.signal?.aborted`, return the full structured result (pass/fail, per-check statuses, digest on failure, `runId`) in the tool response and mark the run's chat delivery as claimed so `verifyFlow.settle()` does not also send a follow-up message.
  - If the wait expires (or <5s remain after `gateOr`), release the claim and return `{ runId, status: 'running' | 'queued', ... }` telling the agent to end its turn; `settle()` sends the follow-up message when it finishes.
  - If `ctx.signal` aborts before the response is handed over, release the claim immediately so `settle()` sends the follow-up message.
  - Note: if `gateOr` detaches at `interactionAckSeconds` (45s), the card was not moved yet; behavior stays as today (user's later answer replays as a user turn).
- **`kleron_task_status` (C6):** include `latestCheckRun` (from active/queued runner state or `runStore.latestForCard(cardId)`): `runId`, `status`, `startedAt`, `finishedAt`, per-check `{ name, status, durationMs, failureCount }`, and `digest` when failed.

## Blocking checks in the shell (C7)

- **What matches:** a whole command from `.kleron/checks.json`, compared after trimming and collapsing spaces, including each segment of a chain (`&&`, `;` for PowerShell 5.1, or wrapped `cmd /c` / `powershell -Command`). Reuse `src/main/familiar/policy/shell.ts` (`parseShell`) and `commandPolicy.ts` rather than naive `&&` splitting. Compare the base command too, so `npm run test:run` matches a check that adds reporter flags.
- **What doesn't:** anything that names a file or narrows the run, such as `npx vitest run src/foo.test.ts` or `npm run test:run -- src/foo.test.ts`.
- **When active:** only when `kanban.blockShellChecks` is on, the chat has a current bound card (checked at call time against fresh binding state, not stale cache), and `readChecks(pmRoot).status === 'ok'`.
- **The reply:** tells the agent to use `kleron_run_checks` for a result now, or `kleron_task_in_review` when the work is done.
- **Fails open everywhere:** this is a cost guard, not a security boundary. Because the shared `shellGate.ts` relay, `gateHook.ts`, and Codex `hookTrust.ts` currently fail *closed*, add an explicit fail-open mode for C7 so neither startup errors nor an unreachable Kleron server ever block a chat or hang a shell command.
- **Setting:** `kanban.blockShellChecks`, boolean, default `true`, on the Kanban settings tab (`SettingsKanban.vue`). Tier `'ungated'` (`// sub-setting of kanban.enabled`).

| Sessions | Where it goes & code-verified caveats |
|---|---|
| Familiar runs | Add the rule to `squadToolGateFor` (`src/main/familiar/squad/squadGate.ts`). Thread `conversationId` into the gate and resolve `.kleron/checks.json` from `pmRoot` (not the worktree `cwd`). |
| Antigravity chats | Add to the existing `PreToolUse` hook in `agySession.ts` / `agyChatHookAnswer`, **before** the `mode !== 'default'` early return, matching `run_command` (not just file writes). Thread `conversationId` from `agyChat.ts` into the closure. Folders with a pre-existing `.agents/hooks.json` fail open as today. |
| Claude chats | Attach a PreToolUse-only `--settings` hook (`Bash\|PowerShell` matcher) in `ClaudeStreamSession.ts`. **Do not** route through `toolGate`, which sets `permissionHandler` and suppresses interactive user permission cards. Fail open on hook setup error. |
| Codex chats | Attach a fail-open `PreToolUse` hook via App Server's hash-trust flow (`appServerSession.ts`, `hookTrust.ts`), since interactive chats run with `approval_policy="never"`. Must not abort session startup if trust fails. |
| Cursor chats | Attach a fail-open `beforeShellExecution` hook via `--plugin-dir` (`cursor/session.ts`). Cannot use `CURSOR_CONFIG_DIR` (would overwrite the user's Cursor config). |
| HTTP providers | In-process in `src/main/adapters/http-agentic/session.ts`, before the `tool?.mutating` permission card so blocked checks return immediately without prompting the user. |
| Kiro and other ACP brands | Kiro advertises `terminal: true` and runs shell via `createTerminal` (`kiro/clientTools.ts`), so it can be blocked in-process; however Kiro's refusal currently returns only `"rejected"` without reason text, so keep the prompt nudge too (and probe whether a `terminal/create` error message surfaces to the model). Other ACP brands (`terminal: false`) get prompt text only unless they already intercept shell calls. |

**Probes executed before WS70-4 landed (Windows 11):**
1. **Claude (`2.1.347`):** Verified `--settings` `PreToolUse` (`Bash|PowerShell`) fires and blocks with `permissionDecision: "deny"` under `default`, `acceptEdits`, and `auto` modes, with zero `can_use_tool` prompts on denied commands, silence allowing commands normally, and `ELECTRON_RUN_AS_NODE=1` preserved.
2. **Cursor (`2026.02.27-e7d2ef6` on test host, pre-`--plugin-dir` & unauthenticated):** Live `--force` + `--plugin-dir` `beforeShellExecution` could not be re-probed on this older install (`--plugin-dir` `hooks/hooks.json` was previously verified on `2026.09.23`). Because `shellHookCommand` on Windows omitted `ELECTRON_RUN_AS_NODE=1` (unlike POSIX `/usr/bin/env`), `gateHook.ts` now writes a sibling `shell-gate.cmd` wrapper for Cursor on Windows that re-sets `ELECTRON_RUN_AS_NODE=1` (verified against `electron.exe` with `ELECTRON_RUN_AS_NODE` unset under `cmd.exe` and PowerShell) so Windows never spawns a second Kleron window. If a Cursor release ignores plugin hooks under `--force`, the hook fails open cleanly.
3. **Antigravity (`1.5.31`):** Verified `run_command` reaches `.agents/hooks.json` `PreToolUse` and is blocked (`decision: "deny"`, 0 permission requests) in both `default` and `auto` modes (`offeredModes: ["default", "accept-edits", "auto", "plan"]`).
4. **Codex App Server (`codex-cli 0.177.4`, bonus probe):** Uncovered two Windows quirks fixed in WS70-4: (a) session-flag hook keys are drive-prefixed on Windows (`C:\<session-flags>\config.toml:pre_tool_use:0:0`), accepted via `isCodexSessionHookKey` in `hookTrust.ts`; (b) Codex executes hooks via PowerShell on Windows, where a command starting with a quoted path exits 1 without `& ` (`codexHookCommand` in `src/shared/adapters/codex.ts`). With both fixes, `PreToolUse` (`matcher="Bash"`) fired under `approvalPolicy="never"` and blocked shell commands cleanly.

The same rule reaches the agent as text: add one line to `lifecycleNudge` in `src/main/kleron-tools/conversation.ts` (and cover chats that pinned a card before binding via WS69-3 or pinned-card context).

## Checks UI in Chat (C8, C10)

Follow Kleron's existing two-surface pattern for delegates/background tasks (`ChatSubagentCard.vue` in `RoundGroupView.vue` + live rows in `ChatWaitingBar.vue`), built with `@nuxt/ui` v4 primitives:

- **Inline Checks Card (`ChatChecksCard.vue` in `RoundGroupView.vue`):**
  - Renders whenever a round invokes `kleron_run_checks` or starts checks via `kleron_task_in_review`, linked by `runId` (returned in both tool payloads and persisted with the tool result so reloading the chat retains the card).
  - Subscribes to live state in `useChecksStore` while active, falling back to stored summary/result once settled.
  - **Header:** clickable **Checks badge** (status icon + `Queued` / `Running` / `Passed` / `N failed` / `Cancelled`), elapsed/total duration, bound card chip (if any), and a **Cancel** button (`UButton`) while running or queued (with optional **Cancel & kick back** for verify runs per C10).
  - **Body:** compact per-check rundown — each check (`lint`, `typecheck`, `test`, …) showing live status icon (pending / spinning / passed / failed / timed-out / skipped / cancelled), duration, and failure count badge on failures.
  - Clicking the Checks badge opens the `Checks` panel focused on that `runId`.
- **Live Checks row in `ChatWaitingBar.vue`:**
  - Shown whenever a check run belonging to the active conversation (via `CheckRun.conversationId` or its bound card) is `running` or `queued`.
  - Displays a clickable **Checks badge** (e.g. `Checks · 1/3 passed · typecheck running` or `Checks queued`), elapsed timer, and **Cancel** button (with kick-back option for verify runs).
  - Keeps slow background runs (C4) visible and cancellable even after the agent's turn has ended and the inline card has scrolled out of view.

## Checks Panel & Pushed Logs (C9, C10, C11)

- **Panel registration:**
  - `id: 'checks'`, `title: 'Checks'`, `defaultSlot: 'bottom'`, `singleton: true`, `minTier: 'lite'` (available in all experience modes; ungated — no `panels.enabled.checks` flag needed; record in `spec-experience-modes` Tier decisions table).
  - Wire into `src/shared/panels.ts`, `panelLoaders.ts`, `PanelHost.vue`, `src/shared/commands.ts`, `src/shared/menuSchema.ts`, `src/shared/shortcuts.ts`, and `useAppShortcuts.ts`.
- **Unified entry point (replaces Terminal log tab):**
  - Replace `useChecksStore().openLog(run)` with `openRun(runOrId)`: selects `runId` in `useChecksStore` and opens/focuses the `Checks` panel via `useLayoutStore().ensurePanel('checks')`.
  - Retarget every existing checks trigger to `openRun`: `ChatChecksCard`, `ChatWaitingBar`, `CheckRunChip` (`BottomBar.vue`, `KanbanCard.vue`, `KanbanListRow.vue`), and the `runAndReport` toast action. Remove the read-only Terminal checks log tab path (`openLogTab` / `followLog` polling).
- **Panel layout (`ChecksPanel.vue`):**
  - **Run list** (scoped to active space, filterable by All / Card / Failed):
    - **In Flight:** currently running and queued runs at the top, with live per-check indicators, elapsed timer, and **Cancel** button.
    - **History:** completed prior runs below (loaded via `checks:list`, backed by `SqliteCheckRunStore.recent` — up to 200 runs), showing status badge, pass/fail counts, card badge (clickable to open card), folder/worktree name, trigger (`In Review` / `Agent` / `Manual`), timestamp, and duration.
  - **Selected run detail:**
    - Header: status, folder/worktree, clickable card link, trigger, duration, **Cancel** (running/queued), **Kick back to In Progress** (on a cancelled or running verify run whose card is still in `In Review`), and **Re-run** (settled).
    - **Per-check list:** status, exit code, duration, structured `file:line` failure list (clicking opens the file at line in the Editor via `useEditorPanel().openFile`), and output log with Copy button.
- **Data model & IPC additions:**
  - `CheckRun`: add `conversationId?: string | null`, `trigger?: 'verify' | 'tool' | 'manual'`, `cancelReason?: 'user' | 'superseded' | 'shutdown'`; add `'queued'` to `CheckRunStatus`.
  - `CheckRunSummary.checks[]`: include `failureCount` so chat cards and panel rows show counts without fetching full run details.
  - New IPC channels (`src/main/ipc/kanbanHandlers.ts`, `src/shared/ipc/contract.ts`, `src/preload/domains/kanban.ts`):
    - `checks:cancel` `(pmRoot, runId, opts?: { kickBack?: boolean }) => Promise<boolean>`
    - `checks:kick-back` `(pmRoot, runId) => Promise<boolean>` (moves a cancelled verify run's `In Review` card back to `In Progress` and notifies the owning chat)
    - `checks:list` `(pmRoot, opts?: { limit?, cardId?, dir? }) => Promise<CheckRunSummary[]>`
    - `checks:get` `(pmRoot, runId) => Promise<{ run: CheckRun; tails: Record<string, string> } | null>`
    - `checks:subscribe-log` `(pmRoot, runId, checkName?) => Promise<{ snapshot: string }>` + `checks:unsubscribe-log` `(runId) => void` + pushed event `checks:log-chunk` `{ runId, checkName, chunk }` (C11). `CheckRunner` only emits chunks to subscribed windows/runs, sending an initial buffer snapshot on subscribe so opening mid-run shows prior output seamlessly.

## Cards

| Card | Covers | Depends on |
|---|---|---|
| WS70-1 | C2 + runner/store foundation: the four routes, "couldn't start" message, per-dir FIFO queue (validate-first, stale-drop, no-cancel), `CheckRun` fields (`queued`, `conversationId`, `trigger`, `cancelReason`, `failureCount`), `cancelById` + user-cancel stay-in-review semantics, all 4 early-release sites + `boundTaskIdCache` invalidation | |
| WS70-2 | C7 core: shell command matcher (`parseShell`), `kanban.blockShellChecks` setting, fail-open hook/relay mode, `conversation.ts` nudge, and existing gates/hooks (Familiar `squadGate`, Antigravity `agySession`, HTTP `http-agentic`, Kiro `createTerminal`) | |
| WS70-3 | C3–C6: MCP `AbortSignal`/disconnect plumbing into `KleronToolContext`, in-call wait up to 45s (from tool entry), single delivery claim/fallback, `verifyFlow.start()` handle (including squad-deferred), and `kleron_task_status` latest run | WS70-1 |
| WS70-4 | C7 new chat hooks: Claude (`--settings`, no `toolGate`), Codex App Server (fail-open hash-trust), and Cursor (`--plugin-dir`), preceded by the Claude/Cursor/Antigravity probes | WS70-2 |
| WS70-5 | C9 + C10 + C11 (Checks panel & pushed logs): `checks:cancel`, `checks:kick-back`, `checks:list`, `checks:get`, `checks:subscribe-log`/`unsubscribe-log`/`log-chunk`; `ChecksPanel.vue` (`bottom`, `minTier: 'lite'`) with in-flight + history + detail + clickable failures; full panel registration (commands, menu, shortcuts, `spec-experience-modes`); retarget `CheckRunChip` and toasts off Terminal log tab | WS70-1 |
| WS70-6 | C8 + C10 (Checks Chat UI): `ChatChecksCard.vue` inline in `RoundGroupView.vue` (bound to `runId`, persisted across reloads) + live Checks row in `ChatWaitingBar.vue`; per-check rundown, Cancel + optional Kick back, and clickable badge opening the Checks panel on that run | WS70-1, WS70-3, WS70-5 |

WS69-3 (assign a pinned card on submit) removes the most likely cause of the missing binding. The two are independent and can land in either order.
