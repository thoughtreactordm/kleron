---
taskId: 01KYGTATN5PR7RT3PG0RT1W8ER
title: CodeTab conversion to CodeMirror (non-blocking format-on-save)
status: in-progress
priority: high
labels:
  - editor
  - renderer
  - codemirror
workstream: WS15
workstreamId: WS15-3
dependsOn:
  - 01KYGT9DYA0PJMV4D23CDQ3TP9
  - 01KYGTA2Y2MHXAT1HC7A7CKRNM
effort: high
order: 1
created: '2026-07-27T03:36:40.356Z'
updated: '2026-07-27T17:17:27.597Z'
---
**Agent:** _tbd_ (effort: high) · convert the main code editing surface; absorbs the WS8-2 save-slow fix by design.

**Goal:** `CodeTab.vue` runs on CodeMirror with full behavior parity: dirty tracking, auto-save (delay/focus-change), format-before-save that never blocks the save path, pendingReveal (line/column jump), pin-to-chat, drag handle. The code store's two Monaco leaks get resealed.

### Scope
- `src/renderer/src/components/code/CodeTab.vue` — replace `monaco.editor.create` with `createEditor` from WS15-1; doc via `docRegistry`; `updateListener` for dirty tracking (`codeStore.markDirty`) and auto-save scheduling; blur handler for `autoSave: 'onFocusChange'`; paste handler for `formatOnPaste`.
- **Save flow (WS8-2 fix-by-design):** Ctrl+S writes the buffer immediately via `window.api.fsWriteFile`, then formats async (`formatCode` from `src/renderer/src/monaco/formatterCoordinator.ts` — module relocates to `codemirror/` or `formatting/`) and applies as a dispatched changeset preserving selection/scroll, followed by a silent re-save. Blur path identical. UI feedback <100ms regardless of file size.
- `pendingReveal` → `EditorView.dispatch({effects: EditorView.scrollIntoView(...)})` + selection set.
- Pin-to-chat action + drag handle reposition (selection/scroll listeners replace `onDidChangeCursorSelection`/`onDidScrollChange`).
- `src/renderer/src/stores/code.ts` — `registerEditor` stores `EditorView`; retype `getActiveEditorInstance(): EditorView | null`; leave `runEditorAction` stub for WS15-4.
- Search/replace: `@codemirror/search` with `search({top: true})`, restyled by the WS15-2 chrome theme.

### Verify
- Open/edit/save/close across TS, Vue, JSON, md; dirty dot + unsaved-changes modal behave as today.
- 500KB file: Ctrl+S responsive <100ms, formatted result identical to blur-path result.
- File-explorer click, chat file reference, git action, palette file mode all still open files (store contract untouched).
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS15-1, WS15-2. After this card, Monaco remains only in DiffTab/MarkdownEditor. Push → in-review. Context: [[spec-codemirror-editor]] §3 store seams.
