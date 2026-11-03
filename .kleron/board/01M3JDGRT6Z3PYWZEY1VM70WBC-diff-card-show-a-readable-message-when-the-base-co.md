---
taskId: 01M3JDGRT6Z3PYWZEY1VM70WBC
title: 'Diff card: show a readable message when the base commit is missing'
status: in-review
priority: low
labels:
  - bug
  - git
  - chat
  - diff-card
  - follow-up
triageKind: bug
order: 1
created: '2026-09-27T21:49:41.555Z'
updated: '2026-11-03T22:42:32.830Z'
---
Split from `01M3HZE76TWMAZ5EP1R0F18WPA` (agent worktree created in the wrong repo folder). #111 fixed the cause of that card.

### Status (validated 2026-11-03 on `0-27-1/pkm-and-evaluation`)
- **The cwd half is done.** `captureDiffCard` in `src/renderer/src/stores/chat.ts:~3530-3575` now passes the tab's `cwd` (or the stream's cwd) to `window.api.gitDiffPatch(baselineSha, cwd)`, and the handler runs `createGit(cwd)` (`src/main/ipc/gitHandlers.ts:433-434`). That item is out of scope now.
- **Still open:** if the base SHA is missing from the repo (a deleted worktree, rewritten history, a different repo), `diffSummary` throws `fatal: bad object <sha>`. Electron logs `Error occurred in handler for 'git:diffPatch'`, the renderer catch only calls `console.warn('[diff-card] failed to capture diff')`, and the message gets no diff card and no explanation.

### Fix
- In the `git:diffPatch` handler, catch `bad object` / `unknown revision`. Return a typed result (e.g. `{ files: [], baseMissing: true }`) instead of throwing, so Electron stops logging an unhandled-handler error. Every other failure should still throw.
- In `captureDiffCard`, when `baseMissing` is set, still push a `diff-card` part carrying a short note, e.g. "Can't show changes: the starting commit `<short sha>` is no longer in this repo". The diff-card component renders that note in place of the file list. Use Nuxt UI primitives (a `UAlert` or the card's existing empty state), not custom CSS.

### Acceptance
- [ ] When the base commit is missing, the diff card shows a short readable message instead of nothing.
- [ ] A missing base no longer logs `Error occurred in handler for 'git:diffPatch'`; other git failures still surface.
