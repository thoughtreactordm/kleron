# WS-D-1: Git IPC Expansion

**Branch:** `phase2.5/ws-d1-git-ipc`
**Card:** https://www.notion.so/323735a359b28132ad2dfb82cc07cf8d
**Phase:** Phase 2.5 — QoL and Polish Pass #1

## Summary

Adds four new git IPC channels (`git:branches`, `git:createBranch`, `git:checkoutBranch`, `git:unpushedCount`) to the main process and exposes them through the preload contextBridge with TypeScript types, unblocking the branch management UI (WS-D-2) and dynamic Commit→Push button (WS-D-3).

- **`git:branches`** — Runs `git branch -a` and returns a typed `{ local, remote }` object. Remote names have the `remotes/origin/` prefix stripped and `HEAD`/alias entries excluded, yielding clean branch name arrays ready for UI consumption.
- **`git:createBranch`** — Accepts `{ name, checkout? }`. Uses `simple-git`'s `checkoutLocalBranch` when `checkout: true` (create-and-switch), or `branch([name])` for create-only.
- **`git:checkoutBranch`** — Accepts `{ name }` and calls `git checkout`; surfaces the full git error message in the IPC rejection on conflict so the renderer can display it without parsing.
- **`git:unpushedCount`** — Runs `rev-list --count origin/<branch>..<branch>` and returns the integer ahead-count. Catches all errors (no remote, no tracking branch) and returns `0` safely.
- **Preload exposure + types** — All four methods added to the `api` object in `index.ts` and typed on the `Window.api` interface in `index.d.ts`.

## Files Changed

- `src/main/ipc/gitHandlers.ts` — Added four new `ipcMain.handle` registrations for the new channels
- `src/preload/index.ts` — Exposed `gitBranches`, `gitCreateBranch`, `gitCheckoutBranch`, `gitUnpushedCount` via `ipcRenderer.invoke`
- `src/preload/index.d.ts` — Added TypeScript declarations for all four new API methods on `window.api`

## Test Plan

- [ ] Call `window.api.gitBranches()` from the renderer DevTools — returns `{ local: string[], remote: string[] }` with clean branch names (no `remotes/origin/` prefix, no `HEAD` entry)
- [ ] Call `window.api.gitCreateBranch('test-branch')` — branch appears in `git branch` output; current branch unchanged
- [ ] Call `window.api.gitCreateBranch('test-checkout', true)` — branch created and checked out; `git:status` reflects new branch name
- [ ] Call `window.api.gitCheckoutBranch('main')` — switches to main branch successfully
- [ ] Call `window.api.gitCheckoutBranch('main')` with a dirty working tree that conflicts — IPC rejects with a readable git error message
- [ ] Call `window.api.gitUnpushedCount()` on a branch with unpushed commits — returns the correct integer count
- [ ] Call `window.api.gitUnpushedCount()` on a branch with no remote tracking — returns `0` without throwing
- [ ] Verify all pre-existing git channels (`gitStatus`, `gitStage`, `gitCommit`, `gitPush`, etc.) continue to function normally
