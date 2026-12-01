---
taskId: 01M8R2PMFA0GV2X5H3FH59WH47
title: >-
  Unified 16ms IPC batcher for all stream adapters, batched fs:changed,
  focus-gated git poll, hover throttle & ChatDatabase batching/indexes
status: in-review
priority: medium
labels:
  - hardening
  - perf
workstream: WS48
workstreamId: WS48-5
dependsOn:
  - 01M8R2MPTBF1KTC4QCH0D8915C
order: 5
created: '2026-12-01T05:54:35.112Z'
updated: '2026-12-01T21:27:54.514Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream C → C2, bullets 2–3 (placeholder `PRF-5`, D7). Runs after WS47's parser/session split (`MOD-3`).

## Scope

- **IPC batching**: unify the duplicated `setImmediate` batchers (`StreamParserService`, `TerminalManager`, `ClaudeStreamSession`) into one shared 16 ms/turn IPC batcher. Route these through it:
  - `http-agentic/session.ts:500-505,964`
  - `kiro/session.ts:45`
  - `antigravity/agySession.ts:27`
  - `perTurnCliSession.ts:259,268`
- Batch `FileWatcherService.ts:226-228` `fs:changed` per debounce window.
- Gate the 30 s git poll (`L263-267`) on window focus and the active space.
- Throttle `previewInspectorIpc.ts:154` `PICKER_HOVER`.
- **SQLite**:
  - `ChatDatabase.ts:730-749` `compactConversationMessages` runs in one transaction.
  - Add an index on `conversations(pinned DESC, updatedAt DESC)`.
  - Promote `subagent_runs` status to an indexed column so `countSubagentRuns` stops doing full-table `json_extract` scans.
  - Cache hot prepared statements, and audit `SquadStore.ts` for N+1 queries and unbounded tables.

## Done when

Streaming on HTTP, Kiro, agy and CLI is still in order and loses no tokens. IPC messages per turn are measurably lower. The schema migration is tested. Lint, typecheck and tests pass.
