---
taskId: 01M8HXPED0S9VZN1ZWN3DFVVYD
title: Cap diff-card capture size so one turn can't bloat chat.db
status: in-progress
priority: high
labels:
  - chat
  - storage
  - perf
workstream: WS20
workstreamId: WS20-12
order: 0
created: '2026-11-28T20:31:39.420Z'
updated: '2026-11-28T20:34:12.007Z'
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

- [x] No `diff-card` part goes over the total cap, whatever the turn's diff size.
- [x] Merge-sized turns (1,000+ files) don't start one `git diff` process per file.
- [x] Truncated files render clearly and can still be opened as a full diff from git.
- [x] Unit tests for the cap and skip rules in the main handler. Tests for the truncated rendering in the card.
- [x] `npm run lint && npm run typecheck` pass.

## Notes

- Related question (decide in the card, don't block on it): should a turn that *merges or pulls* show the whole incoming merge as "agent changes" at all? Diffing from HEAD-at-turn-start versus working tree catches agent commits, but it also catches everything a merge brings in.
- Other big storage on this machine is out of scope here: `~/.config/Kleron/cursor-delegate` holds 357 MB of leftover Cursor CLI `store.db` files with no cleanup. That likely needs its own card.

## Decisions

- **Merge turns stay in the card.** The card is the net change since the turn started, and a merge the agent ran is part of that. With the caps, a merge-sized turn costs at most about 1 MB, so it no longer needs special handling. Separating "incoming" from "agent-written" changes would mean diffing against merge parents, which can be its own card if it's wanted.
- **Truncation carries a reason:** `truncated` is `'size' | 'generated' | 'count'` rather than a boolean, so the card can say why a patch is missing.
- **Pre-dirty files are excluded in main** (`exclude` on `git:diffPatch`), before the caps run, so they don't use up the budget.
- **When even file entries stop fitting**, the rest are counted in `omitted` ({files, additions, deletions}). The header totals and `buildFlatContent` include them.
- **No migration for existing cards.** That step was optional, and the one oversized card on this machine was already trimmed by hand.

