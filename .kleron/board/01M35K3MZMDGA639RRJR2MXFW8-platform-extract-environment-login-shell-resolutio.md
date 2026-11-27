---
taskId: 01M35K3MZMDGA639RRJR2MXFW8
title: 'platform: extract environment & login shell resolution (environment.ts)'
status: todo
priority: high
labels:
  - platform
  - infra
  - cross-platform
workstream: WS22
workstreamId: WS22-2
effort: medium
order: 3
created: '2026-09-22T22:17:15.500Z'
updated: '2026-11-10T22:10:37.499Z'
---
## Status (2026-11-27 hygiene pass)

**Already landed (PR #91):** `src/main/platform/environment.ts` exists with `resolveLoginShellPATH` / `getLoginShellPath`. `TerminalManager.ts`, `AntigravityServerManager.ts` and `familiar/upkeep/exec.ts` import it from `../platform`.

**What's left:**
- Move the callers still going through the `services/shells.ts` shim onto `platform/`: `services/CapabilityService.ts`, `services/McpLibraryService.ts`, `services/OllamaDetectService.ts`, `services/delegate/runners.ts` and `executors/registryHost.ts`.
- Replace the lazy `require('../shells')` in `executors/ClaudeCloudExecutor.ts` and `executors/CodexCloudExecutor.ts` first.
- Delete the re-export shim in `services/shells.ts`.

The body below names `ClaudeStreamSession.ts` and the codex/cursor `session.ts` files as callers. They no longer import `resolveLoginShellPATH`, so ignore those bullets.

Extract `resolveLoginShellPATH()` and login shell environment discovery (macOS `dscl`, `-ilc` login shell execution, Windows environment) from `src/main/services/shells.ts` into `src/main/platform/environment.ts`. Decouple environment discovery from terminal UI and wire all background CLI adapters (`ClaudeStreamSession`, `codex`, `cursor`, `antigravity`) to use the unified platform environment service.

## Progress

**Done** — the extraction itself. `src/main/platform/environment.ts` now owns `getLoginShellPath()`, `resolveLoginShellPATH()` and `clearLoginShellPATHCache()`, covered by platform-stubbed tests that exercise the macOS `dscl` and `-ilc` branches on any host.

**Remaining — do not close this card until it lands.** The callers were not migrated; `shells.ts` still re-exports `resolveLoginShellPATH` as a compatibility shim and ~10 modules import it from there:

- `ClaudeStreamSession.ts`, `CapabilityService.ts`, `McpLibraryService.ts`
- `adapters/codex/session.ts`, `adapters/cursor/session.ts`
- `services/delegate/runners.ts`, `services/loop/ouroRuntimeHost.ts`
- `services/loop/executors/ClaudeCloudExecutor.ts` and `CodexCloudExecutor.ts` — these use a lazy `require('../../shells')`, so removing the shim breaks them at **runtime**, not compile time. Migrate these two first and verify by running a loop.

Point every caller at `../platform`, then delete the re-export from `shells.ts`.
