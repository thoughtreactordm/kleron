---
taskId: 01M3D2AACEYZQPTWB89T22K116
title: >-
  chat: background-agent notifications render as empty replies, and a dead
  subagent stays "running"
status: todo
priority: medium
labels:
  - chat-ui
  - subagents
workstream: WS21
workstreamId: WS21-23
order: 24
created: '2026-09-25T19:57:43.680Z'
updated: '2026-11-10T22:10:37.796Z'
---
## Status (2026-11-27 hygiene pass)

**Already landed:** PR #201 clears a resumed subagent from the running list when it finishes. PRs #204 and #206 changed when the empty-text note shows for stopped and thought-only turns, but not for turns that carry only a notification.

**What's left:**
- A turn that carries only a background-agent `task_notification` still makes an empty agent bubble (`NO_OUTPUT_PLACEHOLDER` in `utils/conversationHistory.ts`). Collapse it instead.
- A background task that never gets a terminal event is marked `abandoned` only at hydrate (`stores/backgroundTasks.ts`). Retire it at turn end or session end too.
- The 0-byte stuck-agent case has not been re-checked.

This card is about Claude's background agents, so it is not affected by WS40 removing Cascade.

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
