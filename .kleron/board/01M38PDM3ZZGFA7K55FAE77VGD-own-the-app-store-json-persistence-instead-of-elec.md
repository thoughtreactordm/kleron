---
taskId: 01M38PDM3ZZGFA7K55FAE77VGD
title: >-
  Own the app store JSON persistence instead of electron-store (drops two ajv
  copies and the conf stack)
status: in-review
priority: low
labels:
  - dependencies
  - supply-chain
  - persistence
  - refactor
workstream: WS16
workstreamId: WS16-23
effort: high
order: 0
created: '2026-09-24T03:12:51.319Z'
updated: '2026-11-03T21:38:00.564Z'
---
**Goal:** `electron-store` costs ~23 transitive packages, including two copies of `ajv` and two of `type-fest`, for JSON-schema validation Kleron already does with zod in `src/shared/settings/schema.ts`. It is a genuine refactor because the store owns an on-disk file format, so this is flagged, not scheduled. Do not start it during the 0.9 push without a slot.

### Usage today (verified 2026-09-23)
- `src/main/store/index.ts:11` constructs `new Store<AppStore>({...})`.
- `src/main/ipc/storeHandlers.ts:24-37` exposes `store:get` / `store:set` over IPC, including a sync set used for the `beforeunload` flush (line 31 relies on `electron-store.set()` being synchronous).
- `src/main/services/workspacePersistence.ts:20-89` reads and writes `workspaces` and `activeProject`.
- Renderer consumers: `src/renderer/src/stores/agentRuns.ts`, `src/renderer/src/stores/worktrees.ts` (via the IPC bridge).
- `SettingsService.ts` does **not** use it; settings already have their own JSON read/write and zod validation.

### Scope, if and when it runs
- A ~60-line `JsonFileStore<T>` in main: sync read on construct, sync atomic write (write temp + rename) on `set`, same file path and JSON shape as today so existing user data loads unchanged. Keep the sync contract the `beforeunload` flush depends on.
- Validation with a zod schema for `AppStore`, replacing electron-store's ajv schema option.
- Migrations: check whether `store/index.ts` passes `migrations` to electron-store. If it does, port them; if not, note it.
- **Fix the userData timing while here:** the store must bind its path after `index.ts:90` applies the `-dev` userData suffix, or read it lazily. `SettingsService` has this exact bug today (module-level singleton constructed at import, so dev builds read the production `settings.json`); do not reproduce it in the replacement.

### Verify
- Existing store file loads without migration noise; `git stash`-style round trip of workspaces and active project survives a restart.
- Dev build writes under `Kleron-dev`, packaged build under `Kleron`.
- `npm run lint && npm run typecheck` + vitest green.

### Parallelization
Serialize with anything touching `workspacePersistence.ts` or `storeHandlers.ts` (WS19 Workspaces).

### Lifecycle / sign-off
Push → in-review → human-verify on a real profile.
