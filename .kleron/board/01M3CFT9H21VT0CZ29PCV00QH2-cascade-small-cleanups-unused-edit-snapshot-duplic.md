---
taskId: 01M3CFT9H21VT0CZ29PCV00QH2
title: >-
  cascade: small cleanups (unused edit snapshot, duplicated config and delay
  helpers, shared test harness)
status: in-review
priority: low
labels:
  - antigravity
  - cascade
  - dry
  - tests
workstream: WS25
workstreamId: WS25-15
effort: medium
order: 23
created: '2026-09-25T14:34:24.150Z'
updated: '2026-09-25T20:51:28.240Z'
---
Low-priority cleanups in the Antigravity adapter.

## Work

1. **Unused edit snapshot.** `session.ts:1141-1144` calls `buildEditSnapshotFromCascadeToolResult`, which fully parses the diff and rebuilds the file twice, then keeps only `snapshot.path` for a `slog`. It ran 226 times in 9 days. Either attach before/after content to the `agent:tool-result` event, if that was the intent, or delete the call and log the path directly.
2. **Duplicated config.** `ipc/antigravityHandlers.ts:30-36` copies `serverConfig.ts:20-28`; call `applyAntigravityServerConfig(server)` instead. Also fix `serverConfig.ts`'s docstring, which still describes the removed `configured` flag.
3. **One `delay()`.** Export the protocol's `delay(ms, signal?)` (`AntigravityCascadeProtocol.ts:383`) and use it in:
   - `session.ts:165`
   - `AntigravityServerManager.ts:1081`
   - the inline `setTimeout` promises at `session.ts:825` (the warm-up settle poll, which can't be aborted today) and `writeGuard.ts:153`
4. **Shared test harness.** The fake Cascade client/protocol harness (the `vi.hoisted` constructor factory, `nextRunEvents`, `defaultGen`, the `vi.mock` setup, event waiters; about 60–100 lines) is copied into 4 files:
   - `session.test.ts:20-150`
   - `sessionHardening.test.ts:20-95`
   - `sessionWarmup.test.ts:20-135`
   - `delegate/__tests__/antigravityRunner.test.ts:20-99`

   The protocol fakes are copied into 3 more (`cascadeProtocol.test.ts:26-63`, `cascadeProtocolHardening.test.ts:17-41`, `cascadeRunningLaunch.test.ts:27-39`). `freshManager()` is in two server-manager tests.

   Extract `src/main/adapters/antigravity/__tests__/_harness.ts`, following `src/renderer/src/stores/__tests__/_harness.ts`, and load it through `vi.hoisted(async () => await import('./_harness'))`.

## Verification

`npx vitest run src/main/adapters/antigravity src/main/services/delegate`, with the same test count as before. Then `npm run lint && npm run typecheck`.

Report: findings A5, A6, A7 and the test-harness row.
