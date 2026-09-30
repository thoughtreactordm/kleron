---
taskId: 01M3CFPSSNH5PT4CV50FK22N4H
title: 'terminal: cache shell discovery so spawning a terminal doesn''t freeze the app'
status: in-review
priority: high
labels:
  - terminal
  - performance
  - main-thread
  - windows
  - upstream
workstream: WS25
workstreamId: WS25-2
effort: low
order: 11
created: '2026-09-25T14:32:29.736Z'
updated: '2026-09-25T20:51:20.299Z'
---
**Every terminal spawn blocks the Electron main process for about 1–2 s, freezing the whole UI, keyboard input included.**

`listAvailableShells()` (`src/main/services/shells.ts:187-205`) probes each candidate shell with `canRun()` (`:112-119`). `canRun()` is a synchronous `execFileSync(<shell>, …)` with no timeout and no cache.

It runs on every call to:
- `getShellSpawnConfig` → `TerminalManager.spawnTerminal` (`TerminalManager.ts:282`), which covers every terminal tab and every headless agent run
- the `terminal:listShells` IPC (`TerminalManager.ts:277`)
- preview dev-server start (`PreviewSessionManager.ts:321,1544`)

The candidate list (86852f13) points `powershell.exe`, `powershell` and the System32 absolute path at the same file, so that file was probed up to 3 times.

## Measured (Windows, this machine)

- **At the PR #104 tip:** `listAvailableShells` took 2,231 ms cold, then 1,884–1,978 ms on repeat calls (`docs/plans/bench/m5shells.spec.ts`, `m5shells2.spec.ts`).
- **On `origin/main`:** Michael's `9ce1cc8b` makes the PowerShell probe succeed first time. Probe timings are pwsh 0.37–0.40 s, powershell 0.43 s and bash 0.03 s, so still **about 0.85 s blocked per spawn** (estimated from the parts).

## Work

1. Rebase on `main` first, so you keep `9ce1cc8b`'s PowerShell probe arguments.
2. Memoize the probe result per resolved path in a module `Map<string, boolean>`, or memoize the whole `listAvailableShells()` result.
3. Clear that cache from the existing `clearExecutableCache()` in `src/main/platform/executable.ts`, so a PATH or settings change still re-probes.
4. Skip resolved paths already probed in this pass (a `Set` in the candidate loop).
5. Drop the two re-resolves in `TerminalManager.ts:203,283`. `resolveShell` already returns a resolved path.
6. Optional follow-up: move the first probe off the main thread (async `execFile`) or warm it at startup.

## Ownership

The candidate loop is Stephen's; `canRun` is Michael's. Give Michael a heads-up before merging.

## Test

- Two consecutive `listAvailableShells()` calls run the probe only once per resolved path (spy on `execFileSync`).
- `clearExecutableCache()` forces a re-probe.
- The shell list is unchanged.

## Verification

Re-run `m5shells`: the second call should drop from about 0.85–2 s to microseconds. Then `npm run lint && npm run typecheck`. Live: open three terminals in a row and confirm the UI doesn't freeze.

Report: finding M1 (+M5).
