---
taskId: 01M3YQP408HKMD21DJT8G9CPJ5
title: 'cascade: Stop leaves the command the agent started still running'
status: in-review
priority: medium
labels:
  - antigravity
  - cascade
  - bug
workstream: WS21
workstreamId: WS21-37
effort: medium
order: 146
created: '2026-10-02T16:38:15.833Z'
updated: '2026-10-10T18:30:00.000Z'
---
**Pressing Stop while a Gemini chat is running a shell command marks the step cancelled, but the command's process keeps running.**

Found by the WS21-24 live probe (`__live__/waitingAndStop.live.ts`, row E4, recorded in `PROTOCOL.md` under "Schema RPC probes"):

- A `run_command` step was running `ping -n 90 127.0.0.1`.
- `CancelCascadeInvocation {killBackgroundTasks: true}` moved the step to `CORTEX_STEP_STATUS_CANCELED` within about 5 seconds.
- `ForceStopCascadeTree {conversationId}` did the same.
- After either one, the `PING.EXE` process was still alive 10 seconds later.

The process belongs to the language server's process tree. When Kleron is attached to the Antigravity IDE's hub, that's the IDE's process, not ours, so Kleron can't simply kill its own children.

**Seen on Antigravity 2.19.1 (2026-10-02 rerun of the F1 probe):** the server does not kill the process either, but it now reports when the process finishes. After `CancelCascadeInvocation` the cancelled `ping -n 30` ran to completion, and the server then appended a `CORTEX_STEP_TYPE_SYSTEM_MESSAGE` with `systemMessage.eventType: "task_notification"`, sender `<cascadeId>/task-N`, priority high, and the command's exit code and output. So the server tracks the orphaned command as a background task with an id. Recorded in `PROTOCOL.md` under "Re-verified on Antigravity 2.19.1".

**From WS21-38 (2026-10-03):** a backgrounded command's step carries `taskDetails.id` (`<cascadeId>/task-N`) from its first RUNNING read, and Kleron now registers it as an outstanding task under that id. So the task id is known before Stop is pressed, and a `task_notification` from that sender now resolves the task instead of being dropped as an unknown sender. That applies only to commands that went async; a command still inside its `WaitMsBeforeAsync` window has no `taskDetails` yet.

## Work

- Find out whether the language server kills the process later, after more than 10 seconds or at the next turn. Extend E4 to watch for 60 seconds. (2.19.1: it does not; it posts a `task_notification` when the process ends on its own.)
- Find out whether the step or the server reports the process id anywhere: step metadata, `executionId`, or a terminal or background-task RPC in the published schema (`jetski_cortex.proto` `BackgroundTask`, `SendStepsToBackground`). Start from the `<cascadeId>/task-N` id in the task notification: look for a background-task cancel RPC that takes it.
- Decide what the chat does with the `task_notification` that arrives when the orphaned command ends. Today it never reaches the chat: a new turn starts its cursor past every existing step, and one arriving mid-turn is logged as `system-message-unknown-sender` and dropped, because the sender `<cascadeId>/task-N` was never registered as a background task. If Kleron shows a "may still be running" notice, this notification is the signal to close it.
- Note that `interrupt()` in `session.ts` marks outstanding background tasks abandoned on the assumption that `killBackgroundTasks` ends them; E4 and F1 show the server does not end the process.
- If a pid is available, end the process tree on Stop, but only for commands this conversation started. If not, tell the user in the chat that the command may still be running and name it.

## Test

Live: start a long `run_command`, press Stop, and confirm the process is gone, or that the chat says it may still be running.

## Findings (2026-10-03, F3 probe `__live__/stopProcess.live.ts`)

The schema (now searchable with `check-cascade-schema.mjs`'s decoder) has three more candidates. None ends the process on 2.19.1:

- `CancelCascadeSteps {cascadeId, stepIndices: [N]}` on the task's own step: the step goes `CORTEX_STEP_STATUS_CANCELED`, the `ping` keeps running.
- `ListTerminals {conversationId}` returns nothing: background commands do not run in server-managed terminals, so `TerminalInfo.pid` and `CloseTerminal {terminalId, force}` do not apply.
- No RPC takes a task id or a pid. `BackgroundTask` and `TaskSnapshot` carry ids and log paths, not process ids.

So the server cannot end the process, and when Kleron is attached to the IDE's hub the process is not Kleron's child either.

## Remaining decision

- **Notice (any hub):** tell the user the command may still be running, by name. A notice from `interrupt()` is usually dropped today: a backgrounded command parks the turn, and a parked turn's bubble is already closed. An abandoned `local_bash` task just leaves the running list. So the notice needs renderer work, for example on the background task chip, or a chat message that does not need an open bubble.
- **Kill (owned hub only):** when Kleron spawned the language server, the command is a descendant of Kleron's child process, so Kleron could end that subtree on Stop. It helps only with the IDE closed and is Windows-specific process-tree work.

The notice is the part every user gets; the kill is optional.

## As built (2026-10-03)

Both, and the kill works with the IDE's server too, not just one Kleron spawned. A Windows Job Object would need native code Node cannot create, so Kleron walks the process tree instead.

- `endBackgroundCommand.ts`: lists processes (Windows `Get-CimInstance Win32_Process`, POSIX `ps`), finds the topmost descendant of the language server whose command line contains the task's command (from `taskDetails.description`), and ends that subtree (`taskkill /T /F`; SIGTERM then SIGKILL on POSIX). It never touches the server or anything outside its tree. A 5-minute start window keeps an older run of the same command from matching; the task is only registered once the command goes async, which was 10s after it started in the live build.
- `AntigravityEndpoint.pid`: from discovery on Windows and POSIX, and `child.pid` for an owned server.
- `session.ts`: tasks keep `{commandLine, isDaemon, startedAt}`. `interrupt(id, {endCommands: true})` ends the non-daemon commands. Once the stopped turn has settled, a notice says what happened in a bubble of its own, or inside a turn the user has since started. A daemon (`taskDetails.isDaemon`) is left running and named in the notice. A command that had already finished is reported as finished, not as possibly running. Session `stop()` ends nothing: the 60-minute idle timer and a session restart (a model switch) also reach it, and neither should kill a dev server or a build the user asked for.
- Only the user's Stop ends commands. Pushing a queued message interrupts without `endCommands`, so it cannot kill a build the turn just launched. The flag runs `chat.ts` → preload → `claudeStream:interrupt` → `AgentSessionService` → the brand's session; other brands ignore it.
- A parked turn had no Stop at all: its bubble is closed, so the composer's Stop found nothing to interrupt. `ChatWaitingBar` now shows a Stop button while parked, which calls `chatStore.stopParkedTurn`.
- Tests: `endBackgroundCommand.test.ts` (tree, matching, parsers) and `sessionConfinement.test.ts` (Stop ends it, the "may still be running" path, push leaves it alone, daemons). The session tests fail with the change removed.
- Live (F3b, `__live__/stopProcess.live.ts`, 2.19.1, the IDE's hub): discovery reported the server pid, the helper ended the shell running `ping -n 60`, `PING.EXE` was gone 3s later, and the language server kept running.

Known limits:

- The waiting bar's Stop shows for every brand. On a parked Claude turn it sends the same interrupt, but Claude's background shells are not ended by it.
- A notice outside a turn is a synthetic `turn:start` and `turn:end`, so the Agents panel counts it as one more turn.
- A refused write (WS21-39) stops the turn but leaves background commands running.
- Open question for Stephen: should closing a chat end the commands it left running, as quitting Claude Code ends its shells? Not done, because `stop()` is also the idle reap and the model-switch restart.

## Verified live (QA, 2026-10-09 on 0.26.0-alpha9 and 2026-10-10 on 0.26.0-alpha14)

Packaged build, Kleron-owned server, Gemini 3.8 Flash (High), scratch project `C:\Temp\ws21-qa\project`, runbook `docs/plans/ws21-phase3/testing.md` (local, gitignored).

- **alpha9, Stop (T3): failed.** Stop on a backgrounded `ping -n 40 127.0.0.1` returned `end-command` with `ended` 0 ("no running process matched the command"); the chat said the command had already finished while `PING.EXE` (pid 51572) was alive. Windows lists the process as `"C:\Windows\system32\PING.EXE" -n 40 127.0.0.1`, which never contains the bare command, so the match depended on a shell wrapper row that this run did not have. Fixed in `feb81553`: the matcher strips the directory and a `.exe`/`.cmd`/`.bat`/`.com` suffix from the first token on both sides, accepts an orphaned row whose start time is inside the window, and the tracked command line is the `run_command` call's own `CommandLine` argument, with `taskDetails.description` as the fallback.
- **alpha14, Stop (T3b): passed.** Stop pressed about 32 s into the ping: the chat said "Stopped the command `ping -n 40 127.0.0.1`.", the PID (4500) was gone on the re-query, and `end-command` with `ended` 1 was logged 0.8 s after the interrupt, about 6 s before the ping would have ended on its own. The process-chain capture (the wrapper row) was not run, so that detail is still unrecorded.
- **Open question, answered by `550a4eb8`:** closing a chat ends its commands only when `antigravity.endCommandsOnClose` is on (Settings, Agent Runtimes, under the Antigravity fields, off by default). On, any session end (tab close, delete, model switch, idle timeout) also ends the chat's tracked non-daemon commands, silently; off, the previous behaviour. Stop is unchanged and always ends them. App quit is deliberately not claimed. alpha14 T4 (delete route, setting off): `stop` and `stop-cascade` logged, no `end-command`, and the ping kept running, as documented. The setting-on cases (tab close ends the command, a preset switch ends nothing) were not run in this QA round.

## Experience modes

All modes. A command left running after Stop is a safety problem regardless of mode, and any notice in the chat must read plainly for Lite users.
