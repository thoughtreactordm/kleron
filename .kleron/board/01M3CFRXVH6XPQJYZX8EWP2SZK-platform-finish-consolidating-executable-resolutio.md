---
taskId: 01M3CFRXVH6XPQJYZX8EWP2SZK
title: >-
  platform: finish consolidating executable resolution and check PATH before
  where.exe
status: in-review
priority: medium
labels:
  - platform
  - dry
  - performance
  - windows
  - upstream
workstream: WS25
workstreamId: WS25-10
effort: medium
order: 19
created: '2026-09-25T14:33:39.429Z'
updated: '2026-09-25T20:51:25.581Z'
---
`src/main/platform/executable.ts` was introduced as the single place to resolve executables, but the older resolvers were never moved onto it, so there are now two PATH × PATHEXT engines.

## Duplicates

- **LSP resolver.** `src/main/services/lsp/serverPaths.ts:115-143` (`executableCandidates`, `findExecutable`, Michael) is still used by 15 call sites in `lsp/catalog.ts`, `lsp/serverRegistry.ts:370` and `lsp/userServers.ts:289`.
- **Antigravity install root.** `AntigravityServerManager.ts:75-86` `installRootFromPath` (Michael) walks PATH by hand with sync `existsSync` / `realpathSync`. It does what `resolveRealExecutable` does, and it runs on every `antigravity:listModels` IPC call (Linux).
- **Probe helper.** `executable.ts:262-269` `canRunExecutable` is identical to `shells.ts:112-119` `canRun`.
- **Executable-file check.** `environment.ts:8-17` `isExecutableFile` is identical to the nested `canExecute` in `executable.ts:183-192`, and close to `shells.ts:121-128`.
- **No callers.** `canRunExecutable` and `resolveRealExecutable` have no non-test callers.

## Performance: `where.exe` runs first

`executable.ts:123-144` tries `where.exe` before the manual PATH scan.

| lookup | cost |
|---|---|
| `where.exe` | 53 ms per call |
| `where.exe`, bare-name miss (2 queries) | 136 ms |
| PATH × PATHEXT scan, 81 directories | 1.5 ms |

The only thing `where.exe` uniquely found in testing was the WindowsApps alias, and `isRegularFile` then rejects it. Results are cached per command, so this costs about 300 ms on the first spawn. Measured with `docs/plans/bench/m5shells.spec.ts`.

On `main`, Michael's `6e613fad` reorders `where.exe` output by PATHEXT but still calls it first.

## Work

1. Scan PATH × PATHEXT first. Keep `where.exe` only as a last resort, or drop it.
2. Export `isExecutableFile` and `canRunExecutable` from `executable.ts`, and have `shells.ts` and `environment.ts` use them.
3. Rewrite `serverPaths.findExecutable(name, dirs, env, platform)` as a thin wrapper over `resolveWindowsExecutable` / `resolvePosixExecutable` with `{ extraDirs, pathEnv, pathExt, noCache: true }`. Keep the explicit `platform` parameter its tests rely on.
4. Replace `installRootFromPath` with `dirname(resolveRealExecutable('antigravity'))`, and cache the candidate list once per process.

## Ownership

Most of the duplicated code is Michael's. Rebase on `main` first, since `executable.ts` changed there.

## Verification

`npx vitest run src/main/platform src/main/services/lsp src/main/services/__tests__/shells.test.ts`, then `npm run lint && npm run typecheck`.

Report: findings M2 and M3.
