---
taskId: 01KYTG48HQBRMDGPPEX28S4ME6
title: 'Multi-instance: single-instance lock + open-to-fresh-state'
status: in-review
priority: medium
labels:
  - main
  - electron
  - lifecycle
workstream: WS16
workstreamId: WS16-8
dependsOn:
  - 01KYTG3MAP4RGEFS6R4035XJ3P
effort: medium
order: 2
created: '2026-07-30T21:50:43.766Z'
updated: '2026-08-21T16:58:09.942Z'
---
**Agent:** _tbd_ (effort: medium) · launching Kleron twice should not fight over the same project.

**Goal:** A second Kleron launch does something deliberate — either focuses the existing window or opens to a clean state — instead of silently restoring a project that another instance already has open.

### Current state (verified)
- `app.requestSingleInstanceLock()` appears **nowhere** in `src/main`. Every launch is a fully independent instance.
- The active project is persisted globally via `window.api.storeSet('activeProject', path)` (`stores/app.ts`), so **every** instance restores the same project on boot — two instances, one project, two sets of watchers, two SQLite handles, two PTY registries.
- The renderer opens a project by listening for `onKleronOpenProject` (`useProjectOpenHandler.ts`), so the main process is already the thing that decides what opens.

### Scope
- **Decide the model first and write it on the card before coding.** Two coherent options:
  1. **Single instance** — `requestSingleInstanceLock()`; a second launch fires `second-instance` on the first, which focuses its window (and opens a project if a path was passed on argv). Simplest, matches VS Code's default-ish feel, and sidesteps every concurrency question below.
  2. **Multi-instance with per-instance project state** — track which project paths are open (a lockfile under the project's `.kleron/`, or a small registry in userData). A new instance skips a project already claimed and opens to the welcome/fresh state. More flexible, and the doc's wording leans this way.
- **The concurrency question is what actually decides it.** Two instances on one project both write `.kleron/board.json`, `.kleron/wiki/*`, `workstreams.json` and the SQLite chat db. Those files are git-tracked with idempotent writes ([[kleron-pm-files-tracked]]), which prevents *timestamp churn* but not *lost updates*. If option 2 is chosen, the claim mechanism is load-bearing, not a nicety — and stale locks (from a crash) need a recovery path or the app becomes unopenable.
- Whichever is chosen: a fresh instance must land on `/welcome`, not on a half-restored project.
- If option 2: the project-claim registry lives in main and is surfaced to the renderer, so the welcome screen can show "already open in another window" rather than failing on click.
- Handle `activeProject` restore-on-boot accordingly — it currently has no notion of "someone else has this".

### Decision (chosen: Option 2 — multi-instance + per-project claim)
Multiple Kleron instances may run, but no two may open the **same** project. A
main-process `ProjectClaimRegistry` (JSON registry under `app.getPath('userData')`,
guarded by an atomic `mkdir` lockfile) records `projectPath → { pid, claimedAt }`.

- **Stale-lock recovery** is PID-liveness based: on every read, entries whose
  owning PID is no longer alive (`process.kill(pid, 0)` → `ESRCH`) are pruned, so
  a SIGKILL'd instance never permanently blocks a project. The lockfile itself has
  an age-based breaker.
- **Boot:** claim `activeProject` before starting watchers; if another live
  instance already holds it, skip the restore (leave the persisted pointer intact)
  and land on `/welcome`.
- **Runtime:** the claim/release is done inside `project:setPath` (the single
  choke point all opens funnel through). Opening a claimed project is refused;
  switching releases the old claim and claims the new one; closing releases.
- **Quit / crash:** `before-quit` releases all of this instance's claims; unclean
  exits are handled by the PID-liveness prune above.
- **Renderer surface:** `project:getClaimedByOthers` lets `/welcome` badge + disable
  recents already open elsewhere; `openProject` returns `false` on refusal so no
  caller half-opens.

### Verify
- Launch Kleron twice from a terminal. Confirm the chosen behavior happens, and that no two instances have watchers on the same project root.
- With two instances (option 2): edit a kanban card in each on *different* projects → no cross-talk, both boards correct.
- Kill an instance uncleanly (SIGKILL) and relaunch → no stale lock blocks the project.
- Linux, and at minimum a sanity pass on the other platforms the build matrix produces.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on the project-switch teardown card — a clean per-project teardown is what makes "open to a fresh state" mean anything. Branch `ws16/single-instance`. Push → in-review.
