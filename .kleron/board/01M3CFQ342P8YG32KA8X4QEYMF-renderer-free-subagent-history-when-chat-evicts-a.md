---
taskId: 01M3CFQ342P8YG32KA8X4QEYMF
title: >-
  renderer: free subagent history when chat evicts a conversation, and cap
  delegate tool input
status: in-review
priority: high
labels:
  - renderer
  - memory
  - subagents
  - delegate
workstream: WS25
workstreamId: WS25-3
effort: low
order: 12
created: '2026-09-25T14:32:39.286Z'
updated: '2026-09-25T20:51:20.817Z'
---
**Every conversation you visit keeps all of its subagent history in memory until the app restarts.**

Chat's eviction pass, `evictStaleConversations` (`src/renderer/src/stores/chat.ts:2310-2331`, the WS20-10 leak fix), drops old conversation state but never calls `useBackgroundTasksStore().dropConversation()`. The only callers today are conversation delete (`ChatSidebar.vue:270`) and project close.

`subagentsByConversation` (`src/renderer/src/stores/backgroundTasks.ts:66`) therefore keeps every visited conversation's subagents: up to 500 steps each while live, 200 when hydrated from SQLite.

Delegate steps make this worse. The activity wrapper in `src/main/services/delegate/runners.ts:313-327` forwards the whole parsed `toolInput` over IPC. The result is capped at `MAX_STEP_RESULT_CHARS = 2000` (`:233,333`), but the input isn't, so every `write_file` / `edit_file` step carries the full file body. The same arguments are parsed a second time in `delegate/index.ts:169`.

## Measured

- Synthetic fixture (20 conversations × 5 subagents × 500 steps × about 2 KB): **95.6–103 MB heap** (`docs/plans/bench/bgtasks.spec.ts`). Real subagents are usually shorter, so treat this as the upper end.
- The second parse costs 67 µs for a 130 KB args string, which is negligible (`delegateGate.spec.ts`).

## Work

1. In the eviction loop, `if (bg.countFor(key) === 0) bg.dropConversation(key)`, reaching the store lazily as `chat.ts:2764` already does to break the import cycle. Never drop a conversation that has a running task.
2. `dropConversation` already resets the hydrated flag, so reopening a conversation reloads it from SQLite. Confirm that with a test.
3. In the `runners.ts` wrapper, cap string values inside `toolInput` at `MAX_STEP_RESULT_CHARS` before `onStep`. Pass the parsed object on so `makeRunTool` doesn't parse it again.
4. Leave `StreamParserService.ts:672`, where Claude-native subagents also send uncapped `toolInput`, to Michael. Mention it in the PR.

## Test

- An evicted conversation with no running tasks has no entries in `subagentsByConversation`. One with a running task keeps them.
- Reopening an evicted conversation re-hydrates it.
- A delegate `write_file` step with a 50 KB body reaches `onStep` with `toolInput` string values at most 2,000 characters long.

## Verification

`npx vitest run src/renderer/src/stores src/main/services/delegate`, then `npm run lint && npm run typecheck`.

Report: findings S1 and D-P1.
