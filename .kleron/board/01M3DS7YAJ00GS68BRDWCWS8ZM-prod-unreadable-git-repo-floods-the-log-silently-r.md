---
taskId: 01M3DS7YAJ00GS68BRDWCWS8ZM
title: >-
  prod: unreadable git repo floods the log silently; reopening a project shows
  the previous one
status: done
priority: high
labels:
  - bug
  - renderer
  - main-process
  - git
  - workspace
  - production-only
order: 21
created: '2026-09-26T02:38:23.041Z'
updated: '2026-09-26T02:38:25.214Z'
---
**Two bugs found in the production build (0.23.2). Both are fixed on `fix/prod-git-and-workspace` → `model-delegate-updates`.**

## 1. Unreadable git repo: error flood, wrong message, no recovery

Reported 2026-09-25 (Stephen): opening `other-repo` while git refused the repo (`detected dubious ownership`, safe.directory) made the terminal fill with repeating git errors.

### Cause

- Every 5 s the git poll ran about seven separate git commands. When git refused the repo, each one failed, printed a full error, and the failure was then dropped.
- The Git panel treated any failure as "Not a git repository", so the real reason never reached the user, and nothing ever stopped retrying.
- The background refresh could also throw an unhandled promise rejection.

### Fix

- `src/shared/gitHealth.ts`: sorts git's error text into `not-a-repo`, `dubious-ownership`, `other` or `no-active-repo`.
- `src/main/ipc/gitHandlers.ts`: each refresh asks git one question first. If git can't read the repo, the refresh skips every other command.
- `src/renderer/src/stores/git.ts`: reports the failure once: one terminal line, one `git:repo-unreadable` diagnostics entry and one error toast. It logs `git:repo-recovered` when git can read the repo again, and warns again if the problem comes back. "Not a git repo" and the brief moment during project-open before the active repo is known stay quiet. The background refresh can no longer throw.
- `VersionControlView.vue`: shows git's actual message. For the ownership case it also shows the `safe.directory` fix command with a **Copy command** button, plus a **Retry** button.
- `src/shared/errorStrategy.ts`: adds a note that a failure repeating on every poll isn't a "brief blip" to swallow silently.

## 2. File > Close Project, then open another: title bar and Explorer still show the old project

Reported 2026-09-25 (Stephen): closed `other-repo`, opened `kleron`. The title bar and Explorer still said `other-repo`, while the Git panel correctly showed kleron.

### Cause

- The title bar (`ProjectPicker.vue`) and Explorer read the renderer's workspace mirror (`useWorkspaceStore`). `project:setPath` doesn't broadcast `workspace:changed`.
- The only re-sync was a `watch` on `currentProject` inside `FileExplorer.vue`. Closing a project removes the Explorer, so the watch was gone when the project changed. When it came back, `workspaceStore.init()` does nothing after its first run, so the mirror kept the old workspace.
- It could also cause worse problems than a wrong name: new chats and terminals take their working folder from `workspaceStore.activeRepoPath`, so they could have started in the previous project.

### Fix

- `src/renderer/src/stores/app.ts`: `openProject` and `closeProject` now refresh the workspace mirror right after `project:setPath`. When opening, that happens before `emitOpen`, so the stores setting up for the new project see its folders. `openWorkspaceFile` already worked this way.
- `FileExplorer.vue`: removes the old watch.

## Verification

- `npm run typecheck` passes, and the changed files are lint-clean.
- `npx vitest run src/renderer src/shared`: 939/939 pass, including 7 new git tests.
- The full suite has 30 failures in the main-process LSP, antigravity and coreTools specs. They fail the same way on `model-delegate-updates` without these changes.

## Still to check in a production build

1. Remove the `safe.directory` entry for other-repo and open it. You should get one warning line, one toast, and the panel message with the command, but no repeating errors. Run the command, click **Retry**, and the panel should come back.
2. Open a folder that isn't a git repo. It should show the quiet empty state with no toast.
3. Open other-repo, click File > Close Project, then open kleron. The title bar and Explorer should say `kleron`, and a new terminal should start in kleron.

Known limit: the first refresh after opening a broken repo can still print up to five errors, once, because the Git panel's own refresh runs before the first check finishes.
