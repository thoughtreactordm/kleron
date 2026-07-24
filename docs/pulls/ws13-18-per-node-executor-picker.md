# LM-19: Per-node executor picker (local / cloud)

**Branch:** `feat/ouro-loop-builder`
**Card:** `01KXXPC2G8GH02FN760V2JWEQS` — WS13-18 · LM-19 · Per-node executor picker (local / cloud)
**Phase:** 0.9 / WS13 Ouro — Phase 6 Remote (renderer)

## Summary

Replaces the Task inspector stub (`"Full picker lands in LM-19"`) with a labeled executor catalog so each Task node independently chooses Local CLI, Local model (delegate), Claude cloud, or Codex cloud — default remains local; selection persists on the graph via `TaskNode.executorId`.

- **Shared catalog** — `LOOP_EXECUTOR_OPTIONS` (+ `loopExecutorLabel` / `loopExecutorOption`) beside `LOOP_EXECUTOR_IDS`, covering all four registry ids with locality and agent-id hints.
- **Inspector** — Labeled `USelect` with dynamic hint; agent-id field placeholder/hint follows the selected executor. Guard escalate picker reuses the same catalog.
- **Canvas** — Task node subtitle shows the human-readable executor label (and prompt when present).

## Acceptance Criteria

| Criterion | Status |
| --- | --- |
| Switching a node's executor changes where that node runs | Met (`TaskNode.executorId` → `OuroRuntime.visitTask` → `ExecutorRegistry.resolve`) |
| Default stays local | Met (`createDefaultNode('task')` → `LOOP_EXECUTOR_IDS.LOCAL_AGENT`) |
| Selection persists in the saved graph | Met (`executorId` on `TaskNode` round-trips via graphMapper / LoopGraphService) |

## Files Changed

- `src/shared/loop/executor.ts` / `index.ts` — `LOOP_EXECUTOR_OPTIONS`, locality helpers
- `src/shared/loop/__tests__/loop-types.test.ts` — catalog coverage
- `src/renderer/src/components/panels/ouro/OuroInspector.vue` — labeled picker + agent-id hints
- `src/renderer/src/components/panels/ouro/OuroNode.vue` — executor label in subtitle
- `.kleron/board/01KXXPC2G8GH02FN760V2JWEQS-…md` — card status sync

## Test Plan

- [x] `npx vitest run src/shared/loop/__tests__/loop-types.test.ts` — 6 passed
- [x] `npm run lint` — zero errors; six existing `vue/no-v-html` warnings remain
- [x] `npm run typecheck` — Node and renderer typechecks pass
- [ ] Open Ouro → add a Task → inspector Executor shows Local CLI / Local model / Claude cloud / Codex cloud (not raw ids)
- [ ] Leave default → save → reload graph → still `local-agent` / Local CLI
- [ ] Switch to Claude cloud → save → reload → `claude-cloud` restored; node subtitle shows "Claude cloud"
- [ ] Switch to Codex cloud → agent-id hint mentions Settings ENV_ID; run path resolves `codex-cloud` executor
