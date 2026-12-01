---
taskId: 01M8R2MPTBF1KTC4QCH0D8915C
title: >-
  Split StreamParserService (Claude/Cursor) & delegate/runners + shared
  NDJSON/session lifecycle
status: in-review
priority: medium
labels:
  - hardening
  - modularity
workstream: WS47
workstreamId: WS47-3
order: 4
created: '2026-12-01T05:53:31.977Z'
updated: '2026-12-01T18:01:24.599Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream B → B3 (placeholder `MOD-3`).

## Scope
- **`StreamParserService.ts` (2,291 LOC)**: split into `ClaudeStreamParser.ts` and `CursorStreamParser.ts`. Turn the 825-LOC `processStreamObject` into table-dispatched per-event handlers, and make `formatKleronTool` (29 cases) table-driven.
- **`delegate/runners.ts` (2,218 LOC)**: split into `promptBuilder.ts`, `kraRunner.ts`, `cliRunner.ts`, `claudeRunner.ts`, `codexRunner.ts`, `cursorRunner.ts` and `agyRunner.ts`. Extract NDJSON extraction primitives that the chat parsers share.
- **Session lifecycle**: extract a shared `IdleTimer`, `SessionRegistry<T>` and an MCP bind/release helper across `ClaudeStreamSession`, `PerTurnCliSession`, `AcpChatSession` and `HttpAgenticSession`. Decompose `ClaudeStreamSessionService.start` (302 LOC) and `AcpChatSession.connect` (206 LOC).
- **Executors and shims**: remove the legacy alias shims in `src/main/adapters/kiro/` (`kiroProcess.ts`, `events.ts`, `permissions.ts`, `executionPolicy.ts`). Deduplicate `ClaudeCloudExecutor.ts` and `CodexCloudExecutor.ts`, drop the 4 trivial `create*Executor` wrappers, and refactor `LocalAgentExecutor.dispatch` (282 LOC, nesting depth 10).

## Done when
No behaviour change: existing parser and delegate tests pass unchanged, and a chat turn works on Claude, Cursor, Kiro and HTTP. No file in scope is over 1,500 LOC.

Its file set doesn't overlap `MOD-1` or `MOD-4`. It must land before WS48's IPC batcher card (`PRF-5`).
