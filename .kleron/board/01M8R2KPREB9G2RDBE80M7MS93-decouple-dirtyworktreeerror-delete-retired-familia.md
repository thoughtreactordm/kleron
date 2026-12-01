---
taskId: 01M8R2KPREB9G2RDBE80M7MS93
title: >-
  Decouple DirtyWorktreeError & delete retired Familiar v1 (WS31) + Telegram
  settings keys
status: in-review
priority: high
labels:
  - hardening
  - dead-code
workstream: WS46
workstreamId: WS46-2
order: 0
created: '2026-12-01T05:52:59.147Z'
updated: '2026-12-01T06:29:19.852Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream A → A2 (placeholder `HYG-2`, decision D2).

**Why:** Familiar v1 (WS31) is retired and WS37 replaced it, but about 22K LOC is still compiled and exposed on IPC/MCP. A single error class pulls it into Squad's import graph. **Must land before WS47's typed-IPC card (`MOD-1`)**, because it removes 68 dead preload methods.

## Scope
1. Move `DirtyWorktreeError` (`RunEngine.ts:281-285`) and `FamiliarGit`/`WorktreeState` into `src/main/familiar/worktree.ts`, then repoint Squad's imports.
2. Delete `src/main/familiar/RunEngine.ts` (7,745 LOC), `store.ts`, `FamiliarHost.ts`, `prompt.ts`, `familiarHostMain.ts`, `toolBridge.ts`, `upkeep/`, `src/main/ipc/familiarHandlers.ts`, `src/main/kleron-tools/familiar.ts`, the 68 `familiar*`/`onFamiliar*` preload entries (and their `index.d.ts` lines), and the WS31-only shared types and tests.
3. `src/main/ipc/secretsHandlers.ts:7,21`: remove `familiarSecretChanged` and replace the hardcoded `squadChatTokenChanged` with a generic secret-change listener registry.
4. Remove the unused `familiar.connector.telegram.*` keys from `src/shared/settings/{types,defaults,metadata}.ts`. **Keep** the `ChatConnector` interface (`src/main/familiar/connectors/types.ts:147`) for WS32-9.
5. Split what is still active in `src/shared/familiar/types.ts` (2,379 LOC) into `shared/familiar/squad.ts`, `connectors.ts` and `helpers.ts`.
6. **Keep** `dropRetiredFamiliarData()` in `src/main/index.ts` for one release window.

## Done when
- None of the retired WS31 files exist, nothing imports them, and Squad (WS37) still runs a job end to end.
- Lint, typecheck and tests pass.
