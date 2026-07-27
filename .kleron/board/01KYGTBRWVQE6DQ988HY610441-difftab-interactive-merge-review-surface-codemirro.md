---
taskId: 01KYGTBRWVQE6DQ988HY610441
title: DiffTab → interactive merge/review surface (@codemirror/merge)
status: in-review
priority: high
labels:
  - editor
  - renderer
  - codemirror
  - diff
workstream: WS15
workstreamId: WS15-5
dependsOn:
  - 01KYGT9DYA0PJMV4D23CDQ3TP9
  - 01KYGTATN5PR7RT3PG0RT1W8ER
effort: high
order: 4
created: '2026-07-27T03:37:11.322Z'
updated: '2026-07-27T22:25:06.731Z'
---
**Agent:** _tbd_ (effort: high) · the biggest CM win: diffs you can act on, not just look at.

**Goal:** `DiffTab.vue` runs on `@codemirror/merge` with side-by-side (`MergeView`) and unified (`unifiedMergeView`) modes, per-chunk accept/revert controls, an editable modified side, and save through the existing store flow. Agent diffs (chat diff cards, git, review bridge) become an act-on-it review surface.

### Scope
- `src/renderer/src/components/code/DiffTab.vue` — replace `monaco.editor.createDiffEditor`; side-by-side/unified toggle (persist per-tab, same as today's `isSideBySide`); next/prev chunk navigation (`goToNextChunk`/`goToPrevChunk` replace the `diffReview.next` trigger).
- Chunk controls: accept (keep modified) / revert (restore original) per chunk; respect `DiffTab.readOnly` — read-only tabs render view-only with controls hidden.
- Editable modified side wires into the WS15-3 save flow when the diff is backed by a real file; buffer-only diffs (chat payloads) expose "apply to file" instead.
- `src/renderer/src/stores/code.ts` — `registerDiffEditor` stores the merge view; reactive original/modified updates dispatch changesets (replaces `model.setValue`).
- Review integration: `src/renderer/src/reviewBridgeHandler.ts` + `src/renderer/src/stores/reviewStore.ts` — hook `ReviewTab.isReviewed` lifecycle to chunk resolution (all chunks accepted/reverted → reviewable).
- Theming: merge chunk colors derive from the WS15-2 chrome palette (added/removed hues consistent with git panel + chat diff cards).

### Verify
- Chat diff card → DiffTab: chunks render, accept/revert mutate the modified buffer, apply-to-file writes to disk.
- Git diff (real file): edit modified side, save persists; unified/side-by-side toggle + chunk nav work in both modes.
- Large agent diff (real chat payload, 1000+ lines) stays responsive.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS15-1, WS15-3. Perf risk flagged in spec §6 — test large payloads early. Push → in-review. Context: [[spec-codemirror-editor]].
