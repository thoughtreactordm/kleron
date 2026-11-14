---
taskId: 01M7DX9XGQD99CAX7GDXYD6V0M
title: 'Main: per-space contexts in projectState'
status: in-progress
priority: high
labels:
  - p2
workstream: WS35
workstreamId: WS35-9
order: 0
created: '2026-11-14T20:52:09.365Z'
updated: '2026-11-14T21:06:16.611Z'
---
Spec: [[spec-hub]] (P2, H2, H21, H28; P2 findings, card P2-a).

The foundation for several live spaces. Main holds one context per live space, not one module-level `workspace`.

## Scope
- `src/main/services/projectState.ts`: a map of space contexts keyed by space id, plus a **visible** pointer. `getCurrentProjectPath()` and friends resolve against the visible space; nothing else may assume there is only one.
- `project:setPath` becomes space lifecycle IPC: **open, show, hide, suspend, close**. Hide never tears anything down (H2). Suspend and Close semantics land in their own card; this card adds the calls and the context bookkeeping.
- **Claims (H28):** claim on open, release on Suspend or Close, never on hide.
- **Chat DBs** stay open for every live space (`ChatDatabase.ts` already keeps a `Map`). In `chatDbHandlers.ts`, `homeOf` accepts writes for any live space. Today it drops writes for a conversation whose project isn't the current one.
- **MCP root pinning (correctness):** every chat session's MCP binding pins its space's root via `issueSession({ projectRoot })`, for every brand. Antigravity's session doesn't pass `projectRoot` at all today. Without this, a background agent's kanban and wiki tools hit the visible space's board.
- Freeze the space id shape in `src/shared/` first. The watcher card and the renderer-stores card both build on it, and run in parallel after this one.

## Done when
- Two spaces can be opened in main at once, each with its own chat DB and claim, and switching which one is visible changes nothing else.
- An agent turn in a hidden space writes to its own chat DB, and its Kleron tools read its own board.
- Tests cover the context map, the claim lifecycle and `homeOf` routing (main tests stay free of electron imports).
