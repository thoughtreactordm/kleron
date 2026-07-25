# In-stream per-edit diff slices (harness-grade streaming diffs)

**Branch:** `0.9/ws10-7-inline-diff-slices`
**Card:** `01KVBXZAD76G1W9X2C23T01P4T` — WS10-7 · In-stream per-edit diff slices
**Phase:** 0.9 / WS10 — Chat UX polish

## Summary

File edits now surface as compact inline diff slices mid-stream (harness parity), while the end-of-turn git aggregate card remains and is labeled as net/summary so slices and net truth don’t read as duplicates.

- **`buildEditSliceDiff`** (`src/shared/editSliceDiff.ts`) derives unified patches from `edit_file` / Claude `Edit` / `MultiEdit` / `write_file` / `Write` toolInput.
- **`attachWriteFileBeforeSnapshot`** captures prior file content (or `null` for new files) into `before_content` before the HTTP-agentic `agent:file-edit` event emits, so write overwrites get true before/after slices.
- **`useMessageSegments`** promotes slice-capable file-edit tool-uses into first-class `diff-slice` segments (not collapsed chips).
- **`ChatDiffCard`** supports `variant: 'slice' | 'summary'` — summary header is “Net changes” with a Net badge; slices title the file path.

## Files Changed

- `src/shared/editSliceDiff.ts` — shared slice builder + candidate helper.
- `src/shared/__tests__/editSliceDiff.test.ts` — edit/write/MultiEdit/null-path coverage.
- `src/main/adapters/http-agentic/tools/coreTools.ts` — `attachWriteFileBeforeSnapshot`.
- `src/main/adapters/http-agentic/session.ts` — snapshot before emit for `write_file`.
- `src/main/adapters/http-agentic/__tests__/coreTools.test.ts` — snapshot tests.
- `src/renderer/src/composables/useMessageSegments.ts` — `diff-slice` segments; no file-edit collapse.
- `src/renderer/src/components/chat/MessageParts.vue` — render slice + summary variants.
- `src/renderer/src/components/chat/ChatDiffCard.vue` — variant UI, Net badge, slice Diff open.

## Acceptance Criteria

- **HTTP-agentic per-edit inline slices:** Met — `edit_file` old/new + `write_file` with `before_content` → `diff-slice` via `ChatDiffCard`.
- **Claude native same slices:** Met — same `agent:file-edit` event; `Edit`/`MultiEdit`/`Write` inputs handled in `buildEditSliceDiff` (Write without snapshot renders as full-file add).
- **End-of-turn aggregate still renders, labeled net:** Met — existing `injectDiffCard` path unchanged; summary variant shows “Net changes” + Net badge.
- **Lint + typecheck:** Met.

## Test Plan

- [x] `npm run lint` — zero errors; six existing `vue/no-v-html` warnings remain
- [x] `npm run typecheck` — Node and renderer typechecks pass
- [x] `npx vitest run` `editSliceDiff` + `coreTools` suites — 22/22 pass
- [ ] Manual: HTTP agent `edit_file` → compact inline slice appears as the edit lands
- [ ] Manual: HTTP agent `write_file` overwrite → slice shows before/after; new file → all additions
- [ ] Manual: Claude `Edit` → same inline slice treatment
- [ ] Manual: end-of-turn card still appears with **Net** badge / “Net changes” title
