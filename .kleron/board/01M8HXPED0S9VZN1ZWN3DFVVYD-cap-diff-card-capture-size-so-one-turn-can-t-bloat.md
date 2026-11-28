---
taskId: 01M8HXPED0S9VZN1ZWN3DFVVYD
title: Cap diff-card capture size so one turn can't bloat chat.db
status: backlog
priority: high
labels:
  - chat
  - storage
  - perf
workstream: WS20
workstreamId: WS20-12
order: 43
created: '2026-11-28T20:31:39.420Z'
updated: '2026-11-28T20:31:39.420Z'
---
## Problem

A single diff card took up **77 MB** of a 105 MB `chat.db`: this repo's space, in the chat "Git reconciliation after a mismatched merge attempt". That turn did a merge, so `git:diffPatch` (`src/main/ipc/gitHandlers.ts:426`) diffed the turn's baseline against the working tree and got **1,093 files**. Every patch was saved in full in `message_parts.data`, including `.kleron/artifacts/…/v2–v10.html` mock versions at about 3 MB each. After trimming that one card and running `VACUUM`, the DB is 27.5 MB.

The capture path has no limits at all:
- No per-file patch size cap, no total card size cap, no file count cap.
- Generated or bulky paths (`.kleron/artifacts/`, lockfiles, build output) are captured like source files.
- `Promise.all` starts one `git diff` process per file at the same time (1,093 processes here).
- `injectDiffCard` (`src/renderer/src/stores/chat.ts:4277`) saves whatever comes back. It is then also sent over IPC, kept in reactive renderer state, and written to SQLite.

## Proposed fix

1. **Caps in `git:diffPatch` (main):** a per-file patch limit (around 64 KB) and a per-card total limit (around 1 MB, making these settings is optional). Above a cap, keep `filePath`/`additions`/`deletions` and drop the patch, with `truncated: true` on that file entry. Past a file-count limit (around 200), store metadata only.
2. **Skip generated paths:** `.kleron/artifacts/**` and lockfiles get metadata only, never a patch.
3. **Bounded git work:** use one `git diff <ref>` call split per file, or a small concurrency pool, not N processes at once.
4. **UI:** `ChatDiffCard.vue` shows truncated files as "Too large to show inline" and opens the editor diff on demand from `baselineSha` + `cwd`, which the card already stores. If `baseMissing`, keep today's message. The `[n files changed]` summary in `buildFlatContent` stays correct.
5. **Existing data (optional):** a one-off migration that trims oversized patches in existing `diff-card` parts to the same rules, then runs `VACUUM` once.

## Acceptance

- [ ] No `diff-card` part goes over the total cap, whatever the turn's diff size.
- [ ] Merge-sized turns (1,000+ files) don't start one `git diff` process per file.
- [ ] Truncated files render clearly and can still be opened as a full diff from git.
- [ ] Unit tests for the cap and skip rules in the main handler. Tests for the truncated rendering in the card.
- [ ] `npm run lint && npm run typecheck` pass.

## Notes

- Related question (decide in the card, don't block on it): should a turn that *merges or pulls* show the whole incoming merge as "agent changes" at all? Diffing from HEAD-at-turn-start versus working tree catches agent commits, but it also catches everything a merge brings in.
- Other big storage on this machine is out of scope here: `~/.config/Kleron/cursor-delegate` holds 357 MB of leftover Cursor CLI `store.db` files with no cleanup. That likely needs its own card.
