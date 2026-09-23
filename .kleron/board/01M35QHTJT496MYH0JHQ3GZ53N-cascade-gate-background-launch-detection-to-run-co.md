---
taskId: 01M35QHTJT496MYH0JHQ3GZ53N
title: 'cascade: gate background-launch detection to run_command and schedule'
status: backlog
priority: high
labels:
  - antigravity
  - cascade
  - bug
workstream: WS21
workstreamId: WS21-7
effort: medium
order: 88
created: '2026-09-22T23:34:54.288Z'
updated: '2026-09-23T15:10:13.363Z'
---
**Root cause of the ghost background tasks — and of the waiting-bar spinner that never stops.**

In `src/main/adapters/antigravity/AntigravityCascadeProtocol.ts` (~line 674), launch detection runs on every tool result with no tool-name gate:

```ts
const launch = detectBackgroundTaskLaunch(result)
```

Compare the check immediately below it, which *is* gated:

```ts
if (toolCall.name === 'invoke_subagent') { ... }
```

So when the agent uses `view_file` to read a file that merely *discusses* background tasks — `PROTOCOL.md`, a session log, this card — the banner text `running as a background task with task id:` is matched and a ghost task is registered under the reading tool. File reads never emit a completion message, so the ghost stays outstanding forever.

That is what makes the "waiting on N background tasks" blade keep spinning after the agent has finished replying. The blade is working correctly; it is being fed fake tasks.

## Work

- Only call `detectBackgroundTaskLaunch` when `toolCall.name` is `run_command` or `schedule`.
- Never evaluate launch patterns on `view_file`, `write_to_file`, `replace_file_content`, `list_directory`, or any other read/write tool.

## Test

Add to the cascade protocol suite: a `view_file` step whose result contains `running as a background task with task id: task-1971` must emit `tool_result` and **must not** emit `background_task_started`.

## Verification

`npx vitest run src/main/adapters/antigravity` then `npm run lint && npm run typecheck`.

## Note

Touches `AntigravityCascadeProtocol.ts`, which is actively worked on for Linux discovery — coordinate before starting.

Reasoning and forensic trace: `docs/TASK-antigravity-background-tasks-and-waiting-blade.md`.
