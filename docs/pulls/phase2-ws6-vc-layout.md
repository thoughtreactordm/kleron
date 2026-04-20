# phase2/ws6-vc-layout

## Summary

WS-6: Version Control view layout overhaul and feature completion. The VC screen goes from a bare scaffold to a fully functional panel with bulk staging, inline diff queuing, a commit log with GitHub deep links, and an upstream-safe push.

- **VC view redesign** — Header with close button (Escape also closes), error empty state for non-git repos, and a proper two-column layout (fixed file lists left, actions right) that no longer collapses under scroll overflow.
- **Bulk staging** — "Stage All" and "Unstage All" buttons appear contextually when files are present. Empty state copy updated to "Working tree clean" / "No staged changes".
- **File click → diff** — Clicking a staged or unstaged file fetches its HEAD version and current content, opens a diff in the Review store, and navigates to `/review`.
- **Auto diff queue** — On every `loadFileStatus` call all changed files are silently queued into the Review store in the background, so Review view is pre-populated when the user navigates there.
- **Commit log** — New "Recent Commits" section lists the last 20 commits with short hash, message, refs (branches/tags in warning color), and a hover-revealed relative timestamp. Hashes are clickable deep links when the remote is a GitHub repo.
- **GitHub URL resolution** — Parses SSH (`git@github.com:owner/repo.git`) and HTTPS remote URLs to derive a `https://github.com/owner/repo` base, used for commit and future deep links.
- **Upstream-safe push** — `git:push` IPC handler now checks for a tracking branch and runs `--set-upstream origin <branch>` automatically if none exists.
- **New IPC handlers** — `git:log` (returns last N commits with hash, message, date, refs) and `git:remoteUrl` (returns the origin fetch URL), both exposed via preload.
- **Shared `useGitStatus` state** — `branch` and `isDirty` promoted to module-level refs; the project watcher is set up only once. Refreshing from the VC view now updates the bottom bar without extra event plumbing.
- **ReviewTab action bar** — Bottom bar added to each diff tab with file path label, "Approve & Stage" button (stages the file via IPC and refreshes git status), and a close button.
- **`loadFileStatus` reactive** — Switched from `onMounted` to a `watch` on `currentProject` so the panel re-initialises whenever the active project changes.

## Changed files

| Area       | Files                                          |
| ---------- | ---------------------------------------------- |
| IPC        | `main/ipc/gitHandlers.ts`                      |
| Preload    | `preload/index.ts`, `preload/index.d.ts`       |
| VC view    | `renderer/src/views/VersionControl.vue`        |
| Review     | `renderer/src/components/review/ReviewTab.vue` |
| Composable | `renderer/src/composables/useGitStatus.ts`     |

## Test plan

- [ ] Open a git project — VC view shows staged/unstaged file lists and commit log
- [ ] Open a non-git folder — VC view shows "Not a git repository" empty state
- [ ] Click a staged or unstaged file — diff opens in Review view
- [ ] "Stage All" stages all unstaged files; "Unstage All" unstages all staged files
- [ ] Commit log shows up to 20 entries with short hash, message, and refs
- [ ] On a GitHub remote: short hashes are links; clicking opens the GitHub commit page in the browser
- [ ] On a branch with no upstream: Push succeeds (sets upstream automatically)
- [ ] Approve & Stage button in ReviewTab stages the file and refreshes VC / bottom bar dirty indicator
- [ ] Escape key closes the VC view (navigates back)
- [ ] Switch projects — VC view reloads for the new project without a page refresh
- [ ] Bottom bar branch/dirty indicator updates after a commit without needing to navigate away

🤖 Generated with [Claude Code](https://claude.com/claude-code)
