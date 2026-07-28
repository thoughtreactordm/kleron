---
taskId: 01KYGTCF5J3SZRPED3PQP4PB0N
title: Wiki MarkdownEditor conversion (parity + wikilink completion)
status: in-review
priority: medium
labels:
  - editor
  - renderer
  - codemirror
  - wiki
workstream: WS15
workstreamId: WS15-7
dependsOn:
  - 01KYGT9DYA0PJMV4D23CDQ3TP9
effort: medium
order: 4
created: '2026-07-27T03:37:34.129Z'
updated: '2026-07-28T14:12:18.651Z'
---
**Agent:** _tbd_ (effort: medium) · straight parity conversion — no live-preview provisions (rendered view mode already covers it).

**Goal:** `MarkdownEditor.vue` runs on CodeMirror with identical external behavior: same props/emits/exposed API, wikilink completion, hardcoded word-wrap-on and no minimap equivalent. Wiki editing feels unchanged, just native-themed.

### Scope
- `src/renderer/src/components/shared/markdown/MarkdownEditor.vue` — replace `monaco.editor.create` with `createEditor` (markdown language, `EditorView.lineWrapping` hardcoded); doc via `docRegistry` when `filePath` given, transient state otherwise; keep `update:modelValue`/`save`/`update:dirty` emits and `getEditor`/`getContent`/`resetBaseline` exposure so `WikiToolbar`/consumers don't change.
- Wikilink completion: CM `CompletionSource` on markdown using the untouched pure logic in `src/renderer/src/monaco/wikiCompletionMatching.ts` (`matchWikilinkPrefix`, `filterEntries`, `buildInsertText` — module relocates alongside `codemirror/`); vault-path guard + `useWikiIndex` wiring as in `wikiCompletion.ts` today; `enableWikiCompletion` prop semantics unchanged.
- Ctrl+S keybinding via keymap (emit `save`), baseline dirty-compare as today.

### Verify
- Wiki doc edit: type `[[` → completion with title alias insert-text; save round-trips; dirty indicator matches.
- Existing `wikiCompletion.spec.ts` matching tests still pass against the relocated module.
- Kanban card body editing (same component) unaffected.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS15-1; parallel to WS15-4/5/6. Push → in-review. Context: [[spec-codemirror-editor]] §2 wiki decision.
