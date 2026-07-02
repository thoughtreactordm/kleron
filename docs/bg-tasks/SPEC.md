# Background-Task Visibility & Turn Continuity — Specification

Make the chat honest about what the Claude CLI is doing between turns. Today, an agent that has **parked on background work** and an agent that is **genuinely finished** render identically, so the user manually pokes the session to find out which it is. This spec closes that gap: a background-task registry in the stream parser, an honest "waiting" turn state, a live task list in the UI, and reliability guards so the CLI's own auto-recovery isn't sabotaged.

**Theme:** the chat stops lying about "done."

---

## Problem statement

The `claude` process in `ClaudeStreamSession.ts` is persistent — stdin stays open and the CLI owns the background-task machinery. When an agent parks on background work (a `run_in_background` Bash, a `Task`/`Agent` sub-agent) and later resumes, that is the **CLI** internally injecting a `<task-notification>` synthetic turn and producing a fresh `system/init → assistant → result` cycle. The auto-recovery the user sometimes sees is the CLI's, not ours.

Our defects are narrow:

1. **Done vs. parked is invisible.** `StreamParserService` emits `turn:end` on every `result` (≈ line 565); `chat.ts` clears `streamingTurnTerminalId`. A genuinely-finished turn and a turn parked on background work look identical. "Picks up for one turn then ends" = the agent parked *again* on new work, rendered as finished.
2. **The idle reaper can kill a waiting session.** `chat.claudeSessionIdleTimeoutMinutes` (ClaudeStreamSession.ts ≈ 461–476) fires on inactivity. A long background task produces no stdout, so a slow task can trip the reaper and destroy the CLI's auto-recovery. Matches "sometimes it doesn't happen."
3. **State teardown around `AskUserQuestion`.** `completeAgentMessage` (chat.ts ≈ 855) sets `streaming = false` and injects the MCQ. If it also tears down the turn's streaming target, the `control_response` resumes the *same* turn but the follow-up assistant events have no live message to attach to → "answered, then silence."

Bug 2 is independent of the visibility work; Phase 0 confirmed the idle reaper and **refuted** the AskUserQuestion teardown (see below).

---

## Phase 0 — Confirm the two suspected bugs — ✅ COMPLETE

Read-only investigation; full evidence in Appendix A.

- **Bug 1 (idle reaper) — CONFIRMED.** `resetIdleTimer` (ClaudeStreamSession.ts 455–477) only re-arms on stdout data (line 254) or explicit stdin writes (`sendUser` 333, `setPermissionMode` 360, `respondToPermission` 401). Nothing resets on a heartbeat or on `turn:end`. A session silently waiting on background work produces no stdout, so after the default **30 min** (`chat.claudeSessionIdleTimeoutMinutes`) the timer fires `this.stop()` (line 475) and kills the CLI before it can auto-resume. Same pattern in `codex/session.ts:318` and `http-agentic/session.ts:705`. → **Fix lands in Phase 3.**
- **Bug 2 (AskUserQuestion teardown) — REFUTED.** The renderer correctly rebuilds streaming state: `recordPermissionDecision` (chat.ts 957–994) calls `completeAgentMessage(termId, false)` then immediately `startAgentMessage(termId, …)` (line 993), which re-arms `streamingTurnTerminalId` (806–807). Continuation events after an answered question find the fresh streaming bubble via `findStreamingMessage`. → **Removed from plan.** If "answered then silence" recurs, the remaining suspects are the `softStopTerminal` guard (chat.ts:826) racing the answer, or CLI-side `control_response` handling — a separate investigation, not this spec.

---

## Phase 0.5 — Wire-format spike — ✅ COMPLETE

Captured real NDJSON from a live stream-json session running a backgrounded `sleep 12 && echo SPIKE_DONE`. Full shapes in Appendix B. **Key result: the CLI emits dedicated, structured task events — no `run_in_background` sniffing needed.**

- `system/task_started` — `{ task_id, tool_use_id, description, task_type, session_id }`. Fires **before** the parked turn's `result`.
- `system/task_updated` — `{ task_id, patch: { status, end_time } }`. Status transitions (`completed`, presumably `failed`).
- `system/task_notification` — `{ task_id, tool_use_id, status, output_file, summary, session_id }`. The completion signal; `output_file` links to captured output, `summary` is a ready-made label.
- The **parked** turn's `result` has no `origin`; the **auto-resumed** turn's `result` carries `"origin": { "kind": "task-notification" }` — a clean discriminator for "this turn was background-triggered, not user-triggered."
- Both `result`s report `stop_reason: end_turn` / `terminal_reason: completed`, so the `result` event **alone** cannot distinguish parked from done — the **task registry** is what tells us (a `task_started` with no matching completion at `result` time ⇒ parked).

**These `system/task_*` subtypes are currently unhandled in `StreamParserService` and silently dropped** — the parse switch handles `system/init` only. Adding them is the foundation of Phases 1–2.

---

## Phase 1 — Honest turn state (parked vs. done) — ✅ COMPLETE

Smallest slice with the highest payoff. Shipped on `bg-tasks/phase1-waiting-state`. Beyond the waiting chip, this also fixed a latent bug: the auto-resumed turn had **no streaming bubble**, so resumed content was dropped ("responds once then goes silent") — `ensureResumeMessage` now recreates it on an unsolicited `turn:start`.

### Parser (`StreamParserService.ts`)

- Add a per-terminal `pendingBackgroundTasks: Map<taskId, BackgroundTask>` to the parser/turn state.
- **Handle the new `system` subtypes** (currently dropped): `task_started` inserts a `running` task keyed by `task_id`; `task_updated` / `task_notification` transition it to `done`/`failed` by `task_id`.
- On `result` (turn end), branch on tasks still `running`:
  - any running → emit new event **`turn:waiting`** (carries `pendingTaskCount`, `pendingTasks` summary),
  - none running → existing `turn:end` unchanged.
- Tag the resumed turn: when `result.origin?.kind === 'task-notification'`, mark it a background-triggered resume so the UI can label it ("resumed automatically") rather than looking like a spontaneous message.
- Keep the map across turns (it survives `system/init` reset — background tasks outlive the turn that spawned them).

### Shared (`src/shared/streamEvents.ts`)

```ts
interface BackgroundTask {
  id: string             // task_id
  toolUseId: string      // links to the spawning assistant tool_use
  taskType: string       // CLI's task_type, e.g. 'local_bash' (sub-agent variant TBD)
  label: string          // from task_started.description / task_notification.summary
  startedAt: number
  status: 'running' | 'done' | 'failed'
  finishedAt?: number
  outputFile?: string    // task_notification.output_file — link to captured output
}
// StreamEventType additions: 'turn:waiting'
// StreamEvent additions:
//   pendingTaskCount?: number
//   pendingTasks?: BackgroundTask[]
//   resumeOrigin?: 'task-notification'   // set on the auto-resumed turn's events
```

> `task_type` is passed through verbatim rather than mapped to a closed enum — we only captured `local_bash`; the `Task`/sub-agent value is unconfirmed, so don't hardcode a union that would drop unknown kinds. Map to an icon with a default fallback.

### Chat store + UI (`chat.ts`, ChatPanel)

- Route `turn:waiting`: do **not** treat the turn as finished. Render a persistent turn chip: **"⏸ Waiting on N background task(s)…"** with elapsed time, distinct from the normal done state.
- When the CLI auto-resumes (next `system/init` / first assistant event on that terminal), the chip yields back to the live streaming state automatically.

**Exit criterion:** a turn that ends while background work is pending shows the waiting chip, not a completed turn. No more guessing whether to poke it.

---

## Phase 2 — The background-task registry UI — ✅ COMPLETE

Depends on Phase 0.5 (completion signal) and Phase 1 (spawn tracking). Shipped on `bg-tasks/phase2-task-registry`: parser emits `agent:task-started/updated/done`; a live `backgroundTasks` store (self-subscribed, per-conversation, unpersisted) feeds a "Background tasks" subsection on `AgentRunCard`, gated by the new `agents.showBackgroundTasks` setting. `view:agents` / `panel:focus-agents` already reach the panel, so no new palette entry was added.

### Parser

- Emit lifecycle events, mapped 1:1 from the CLI's `system/task_*` events:
  - `system/task_started` → `agent:task-started`,
  - `system/task_updated` → `agent:task-updated` (status/end_time patch),
  - `system/task_notification` → `agent:task-done` (`status: 'done' | 'failed'`, carries `output_file`, `summary`).
- Reconcile completion against `pendingBackgroundTasks`; on the last task clearing while the turn is parked, this is the moment the CLI's auto-recovery is expected — see Phase 3 watchdog.

### Shared

Add the three `StreamEventType`s above; reuse the `BackgroundTask` shape.

### UI — AgentsPanel first, chat strip second

- **AgentsPanel** already subscribes to parser events via `agentRuns.ts` — add a "Background tasks" section: one row per task (label, kind icon, elapsed, status). This is the "display individual background tasks" ask.
- **ChatPanel** waiting chip (Phase 1) becomes expandable → the same task rows inline, so the user sees them without leaving chat.
- Command-palette + settings hooks per standing policy (toggle "show background-task tray", jump-to-AgentsPanel action).

**Exit criterion:** every background task the agent spawns appears as a live, individually-tracked row that resolves to done/failed.

---

## Phase 3 — Reliability guards — ✅ COMPLETE (watchdog deferred)

Depends on Phase 0 (Bug 1 CONFIRMED) and the registry. Shipped on `bg-tasks/phase3-reliability`.

- **Idle-reaper guard (the confirmed fix) — DONE.** `StreamParserService.hasPendingBackgroundTasks(terminalId)` exposes the in-flight registry; when the idle timer fires in `ClaudeStreamSession.ts` it defers the reap (re-arms) while tasks are running, and the task's completion stdout resets the timer normally. Scoped to Claude — background tasks are a Claude-CLI feature, so `codex/session.ts` / `http-agentic/session.ts` don't spawn them and aren't exposed to this task-loss risk (revisit only if that changes).
- **Resume watchdog — DEFERRED (by decision).** The two *confirmed* root causes of "doesn't recover / responds once then stops" — the idle reaper and the dropped resume bubble (Phase 1) — are both fixed. The CLI missing its own auto-recovery was never observed, so the watchdog would guard a speculative case. Revisit only if a parked turn is seen failing to resume after all its tasks complete. The discriminator to build it against, if needed: the resumed turn's `result.origin.kind === 'task-notification'` (Appendix B).

> Bug 2 (AskUserQuestion teardown) was **refuted** in Phase 0 and is not part of this phase.

**Exit criterion (met):** a slow background task no longer loses the session — the reaper defers while work is in flight.

---

## Out of scope

- Changing the CLI's own background-task scheduling — we observe and render, we don't reimplement it.
- Cross-conversation aggregation of background tasks (single-conversation registry only for now).
- Persisting the registry to SQLite — in-memory per live session is sufficient; a parked session's tasks live in the CLI, not our DB.

---

## File touchpoints (index)

- `src/main/services/StreamParserService.ts` — registry, `turn:waiting`, task lifecycle events
- `src/main/services/ClaudeStreamSession.ts` — idle-reaper guard (Phase 3)
- `src/shared/streamEvents.ts` — `BackgroundTask`, new event types + fields
- `src/renderer/src/stores/chat.ts` — `turn:waiting` handling, AskUserQuestion teardown fix
- `src/renderer/src/stores/agentRuns.ts` — feed the AgentsPanel task section
- `src/renderer/src/components/.../ChatPanel*` — waiting chip + expandable task rows
- AgentsPanel component — background-task section
- settings schema + settings tab + command palette — per standing policy

---

## Appendix A — Phase 0 findings

### Bug 1 — Idle reaper — CONFIRMED

`ClaudeStreamSession.ts`:
- `resetIdleTimer()` (455–477) is the only arm site; called from: stdout `data` (254), `start()` (312), `sendUser()` (333), `setPermissionMode()` (360), `respondToPermission()` (401). No heartbeat, no reset on `result`/`turn:end`.
- Timer action (464–475): logs `idle-timeout`, broadcasts `stream:idle-end`, then `this.stop(conversationId)` → `stdin.end()` + SIGTERM after 5s (413–434).
- Default: `chat.claudeSessionIdleTimeoutMinutes = 30` (`defaults.ts:143`, `metadata.ts:917`).
- Vulnerability: a background wait produces zero stdout/stdin, so the timer counts down uninterrupted; a task longer than the window kills the CLI before auto-resume. Same pattern: `codex/session.ts:318`, `http-agentic/session.ts:705`.

### Bug 2 — AskUserQuestion teardown — REFUTED

`chat.ts` / `ChatPermissionPrompt.vue` / `stdoutParser.ts`:
- Interactive requests (`AskUserQuestion`/`ExitPlanMode`) are only queued onto `pendingPermissions` (chat.ts 618, 635) — no `completeAgentMessage`, no `streaming=false` while the card shows.
- On answer, `recordPermissionDecision` (957–994) reads the still-set `streamingTurnTerminalId` (963), calls `completeAgentMessage(termId, false)` (971, clears only the per-turn target, 920–924), echoes the answer, then `startAgentMessage(termId, …)` (993) which re-arms `streamingTurnTerminalId` (806–807).
- Continuation events pass `hasActiveTerminal` (319–323) and bind to the fresh bubble via `findStreamingMessage` (734–756). No orphan/drop. Alternate suspects if symptom recurs: `softStopTerminal` race (826), CLI-side `control_response`.

### Routing mechanism (reference)

`StreamParserService.feed` → `parser:event` IPC → `stdoutParser.ts:initStdoutParser` (147) → filter usage/permission → `routeEventToChat` gated by `alwaysRoute` (lifecycle) or `hasActiveTerminal` (181–188) → `appendPart` → `findStreamingMessage(terminalId)`. Messages bind to `terminalId`; stream terminals derive their owner conversation from the `stream:{convId}` prefix, so routing is focus-independent.

## Appendix B — Captured NDJSON wire formats

Session: one user turn asking for a backgrounded `sleep 12 && echo SPIKE_DONE`. 13 NDJSON lines. Ordered skeleton:

```
[ 0] system/init              model=claude-opus-4-6
[ 1] rate_limit_event
[ 2] assistant                text "Starting the background task now."
[ 3] assistant                tool_use:Bash  input keys=[command, description, run_in_background]
[ 4] system/task_started      <-- fires BEFORE the parked result
[ 5] user                     tool_result "Command running in background with ID: bpqzp5aav…"
[ 6] assistant                text "I started a background task…"
[ 7] result/success           origin=None  stop=end_turn  num_turns=2   <-- PARKED turn
[ 8] system/task_updated      patch.status=completed
[ 9] system/task_notification status=completed  (summary + output_file)
[10] system/init              model=claude-opus-4-6                      <-- CLI auto-resumes
[11] assistant                text "FINISHED"
[12] result/success           origin={kind: 'task-notification'}         <-- RESUMED turn
```

Exact event shapes:

```jsonc
// [4] system/task_started
{ "type":"system", "subtype":"task_started",
  "task_id":"bpqzp5aav", "tool_use_id":"toolu_01Fgm1jhv…",
  "description":"Sleep 12 seconds then print SPIKE_DONE",
  "task_type":"local_bash", "session_id":"f41aa75d-…" }

// [8] system/task_updated
{ "type":"system", "subtype":"task_updated",
  "task_id":"bpqzp5aav",
  "patch":{ "status":"completed", "end_time":1783003340815 } }

// [9] system/task_notification
{ "type":"system", "subtype":"task_notification",
  "task_id":"bpqzp5aav", "tool_use_id":"toolu_01Fgm1jhv…",
  "status":"completed",
  "output_file":"/tmp/…/tasks/bpqzp5aav.output",
  "summary":"Background command \"Sleep 12 seconds then print SPIKE_DONE\" completed (exit code 0)",
  "session_id":"f41aa75d-…" }

// [7] parked-turn result (abridged) — NO origin field
{ "type":"result","subtype":"success","stop_reason":"end_turn",
  "terminal_reason":"completed","num_turns":2, … }

// [12] resumed-turn result (abridged) — origin marks the trigger
{ "type":"result","subtype":"success","stop_reason":"end_turn",
  "terminal_reason":"completed","num_turns":1,
  "origin":{ "kind":"task-notification" }, … }
```

Notes:
- The backgrounded Bash `tool_result` ([5]) echoes `Command running in background with ID: <task_id>` — same `task_id` as the `system/task_*` events, so the tool_result is a redundant secondary signal; the `system/task_*` stream is the primary source of truth.
- Only `local_bash` was captured. A `Task`/sub-agent run should be spot-checked to confirm its `task_type` value before Phase 2 ships icon mapping — but the event *shape* is expected to be identical.
- Raw capture retained at `/tmp/bgcapture/out.ndjson` (ephemeral).
