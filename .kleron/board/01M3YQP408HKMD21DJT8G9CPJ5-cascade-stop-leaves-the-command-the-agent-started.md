---
taskId: 01M3YQP408HKMD21DJT8G9CPJ5
title: 'cascade: Stop leaves the command the agent started still running'
status: backlog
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
updated: '2026-10-02T19:20:00.000Z'
---
**Pressing Stop while a Gemini chat is running a shell command marks the step cancelled, but the command's process keeps running.**

Found by the WS21-24 live probe (`__live__/waitingAndStop.live.ts`, row E4, recorded in `PROTOCOL.md` under "Schema RPC probes"):

- A `run_command` step was running `ping -n 90 127.0.0.1`.
- `CancelCascadeInvocation {killBackgroundTasks: true}` moved the step to `CORTEX_STEP_STATUS_CANCELED` within about 5 seconds.
- `ForceStopCascadeTree {conversationId}` did the same.
- After either one, the `PING.EXE` process was still alive 10 seconds later.

The process belongs to the language server's process tree. When Kleron is attached to the Antigravity IDE's hub, that's the IDE's process, not ours, so Kleron can't simply kill its own children.

**Seen on Antigravity 2.19.1 (2026-10-02 rerun of the F1 probe):** the server does not kill the process either, but it now reports when the process finishes. After `CancelCascadeInvocation` the cancelled `ping -n 30` ran to completion, and the server then appended a `CORTEX_STEP_TYPE_SYSTEM_MESSAGE` with `systemMessage.eventType: "task_notification"`, sender `<cascadeId>/task-N`, priority high, and the command's exit code and output. So the server tracks the orphaned command as a background task with an id. Recorded in `PROTOCOL.md` under "Re-verified on Antigravity 2.19.1".

## Work

- Find out whether the language server kills the process later, after more than 10 seconds or at the next turn. Extend E4 to watch for 60 seconds. (2.19.1: it does not; it posts a `task_notification` when the process ends on its own.)
- Find out whether the step or the server reports the process id anywhere: step metadata, `executionId`, or a terminal or background-task RPC in the published schema (`jetski_cortex.proto` `BackgroundTask`, `SendStepsToBackground`). Start from the `<cascadeId>/task-N` id in the task notification: look for a background-task cancel RPC that takes it.
- Decide what the chat does with the `task_notification` that arrives when the orphaned command ends. Today it never reaches the chat: a new turn starts its cursor past every existing step, and one arriving mid-turn is logged as `system-message-unknown-sender` and dropped, because the sender `<cascadeId>/task-N` was never registered as a background task. If Kleron shows a "may still be running" notice, this notification is the signal to close it.
- Note that `interrupt()` in `session.ts` marks outstanding background tasks abandoned on the assumption that `killBackgroundTasks` ends them; E4 and F1 show the server does not end the process.
- If a pid is available, end the process tree on Stop, but only for commands this conversation started. If not, tell the user in the chat that the command may still be running and name it.

## Test

Live: start a long `run_command`, press Stop, and confirm the process is gone, or that the chat says it may still be running.

## Experience modes

All modes. A command left running after Stop is a safety problem regardless of mode, and any notice in the chat must read plainly for Lite users.
