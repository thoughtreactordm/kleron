# Build ChatDiffCard component with git diff capture and Shiki preview

**Branch:** `m3/p3-diff-cards`
**Card:** https://www.notion.so/352735a359b281a4a506ecfa3d06cbe8
**Phase:** P3: Diff Cards & Actions

## Summary

Adds a `ChatDiffCard` component that automatically captures a git diff after each agent turn and surfaces it inline in chat with Shiki-highlighted syntax and a Monaco diff view shortcut.

- **`ChatDiffCard.vue` component** — Displays a collapsed summary (file count, +/- stats) with the first ~12 lines of the diff highlighted via Shiki `diff` language. An expand toggle reveals the full per-file breakdown. An "Open in Editor" button calls `useEditorPanel().openDiff()` to launch a Monaco side-by-side diff view.
- **Git diff capture pipeline** — `useKickoff.ts` snapshots `HEAD` (via `gitHeadSha()`) before spawning the agent terminal. On agent completion, `chat.ts` calls `injectDiffCard()` which invokes the new `gitDiffPatch` IPC to diff current state against the baseline SHA. Non-empty results are appended to the message as a `diff-card` part.
- **`git:diffPatch` IPC handler** — New handler in `gitHandlers.ts` uses `simple-git` to produce per-file patches (path, unified diff, additions, deletions) filtered to non-binary files.
- **Type system** — Added `diff-card` variant to `ChatMessagePart` union and `DiffCardFile` interface in `types/chat.ts`; `gitDiffPatch` bridged through preload.
- **Shiki `diff` language** — Added `'diff'` to `SHIKI_LANGUAGES` in `shiki.ts` so the language is loaded at startup and available to `CodePreview`.

## Files Changed

- `src/renderer/src/components/chat/ChatDiffCard.vue` — new component: collapsible diff card with Shiki preview and editor integration
- `src/renderer/src/components/chat/ChatMessageItem.vue` — renders `<ChatDiffCard>` for `seg.kind === 'diff'` message segments
- `src/renderer/src/stores/chat.ts` — `injectDiffCard()` captures diff post-completion; `completeAgentMessage` calls it before persisting
- `src/renderer/src/types/chat.ts` — added `diff-card` part type and `DiffCardFile` interface
- `src/main/ipc/gitHandlers.ts` — `git:diffPatch` IPC handler using `simple-git` per-file diff
- `src/preload/index.ts` — exposed `gitDiffPatch` on context bridge
- `src/preload/index.d.ts` — type declaration for `gitDiffPatch`
- `src/renderer/src/utils/shiki.ts` — added `'diff'` to `SHIKI_LANGUAGES`
- `src/renderer/src/composables/useDialog.ts` — comment added (incidental)
- `src/renderer/src/composables/usePromptHistory.ts` — comment added (incidental)
- `src/renderer/src/composables/useThemeSync.ts` — whitespace fix (incidental)
- `package.json` — version bump to 0.7.2

## Test Plan

- [ ] Send a message to an agent that modifies files — a diff card appears below the agent's response
- [ ] Verify the diff card header shows the correct file count and +/- line counts
- [ ] Verify the first ~12 lines of the diff are shown with diff syntax highlighting (green + lines, red - lines)
- [ ] Click the expand toggle — the full diff for all changed files is revealed
- [ ] Click the expand toggle again — the diff collapses back to the preview
- [ ] Click "Open in Editor" — Monaco opens a side-by-side diff view for the changed file
- [ ] Send a message to an agent that makes no file changes — no diff card is rendered
- [ ] Confirm `diff` syntax highlighting works (not plain text / no highlighting errors)
