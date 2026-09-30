---
taskId: 01M3D2AACEYZQPTWB89T22K116
title: >-
  chat: background-agent notifications render as empty replies, and a dead
  subagent stays "running"
status: backlog
priority: medium
labels:
  - chat-ui
  - subagents
workstream: WS21
workstreamId: WS21-23
order: 115
created: '2026-09-25T19:57:43.680Z'
updated: '2026-09-25T19:57:43.680Z'
---
**When a Claude session's background agents finish, the chat shows extra "Agent completed with no text output" replies, and an agent that never ran stays shown as "1 subagent running" indefinitely.**

## Evidence (2026-09-25, conversation `c8e4a152…`)

- Three background `Agent` calls were launched. Two finished and delivered task notifications; each notification started a new turn, and the chat showed several "Agent completed with no text output" bubbles that looked like the assistant replying repeatedly.
- The third agent's output file stayed at **0 bytes for 30+ minutes**, and `TaskStop` on its id returned "No task found". Claude Code had no record of it, yet the waiting bar still read **"1 subagent running"** with an error state.

## Work

- Turns triggered by a background task notification with no assistant text should not render as an empty agent reply (collapse them, or fold them into the parent's subagent card).
- Reconcile the running-subagent count against the stream: a subagent whose task never produced output, or that the CLI no longer knows about, should end as abandoned (the existing `abandoned` status) instead of staying running. Check how `backgroundTasks` retires a background `Agent` task and which terminal event is missing in this case.

## Test

- Unit: a notification-only turn does not create an empty agent bubble.
- Unit: a background task with no terminal event is retired to `abandoned` on the reconciliation trigger (turn end or session end).
- Live: launch a background agent, let it finish; no empty reply, and the running count returns to 0.
