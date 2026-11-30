---
taskId: 01M35K3MZMDGA639RRJR2MXFW8
title: 'platform: extract environment & login shell resolution (environment.ts)'
status: in-review
priority: high
labels:
  - platform
  - infra
  - cross-platform
workstream: WS22
workstreamId: WS22-2
effort: medium
order: 0
created: '2026-09-22T22:17:15.500Z'
updated: '2026-11-29T19:29:04.304Z'
---
## Status (2026-11-29 re-scope)

**Already landed (PR #91):** `src/main/platform/environment.ts` owns `getLoginShellPath()`, `resolveLoginShellPATH()` and `clearLoginShellPATHCache()`. Platform-stubbed tests cover the macOS `dscl` and `-ilc` branches on any host. `TerminalManager.ts` and `familiar/upkeep/exec.ts` import from `../platform`.

## What's left

`src/main/services/shells.ts` still re-exports `resolveLoginShellPATH` as a compatibility shim. 7 callers still go through it:

1. **Lazy requires first.** `services/executors/ClaudeCloudExecutor.ts` and `services/executors/CodexCloudExecutor.ts` call `require('../shells')`. Deleting the shim breaks them at **runtime**, not compile time. Migrate them to a static import from `../../platform` and verify with a real cloud-executor run (Ouro is gone, so there's no loop to run).
2. Static imports:
   - `services/CapabilityService.ts`
   - `services/McpLibraryService.ts`
   - `services/OllamaDetectService.ts`
   - `services/delegate/runners.ts`
   - `services/executors/registryHost.ts`
3. Delete the re-export (and its "~10 modules" comment) from `shells.ts`. `shells.ts` still uses `resolveLoginShellPATH` internally, so switch it to a direct import.

Re-grep `from '[./]*shells'` and `require('[./]*shells')` before deleting the shim.

## No longer relevant

- `AntigravityServerManager.ts` was deleted with Cascade (WS40-6).
- `services/loop/ouroRuntimeHost.ts` was removed with Ouro.
- `ClaudeStreamSession.ts` and the codex/cursor `session.ts` files no longer import `resolveLoginShellPATH`.
