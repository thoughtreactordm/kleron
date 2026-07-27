---
taskId: 01KYGT9DYA0PJMV4D23CDQ3TP9
title: 'CM foundation: packages, createEditor, docRegistry, languages'
status: in-review
priority: high
labels:
  - editor
  - renderer
  - codemirror
workstream: WS15
workstreamId: WS15-1
effort: high
order: 0
created: '2026-07-27T03:35:54.569Z'
updated: '2026-07-27T16:21:03.907Z'
---
**Agent:** _tbd_ (effort: high) · CodeMirror 6 foundation layer — the module everything else builds on.

**Goal:** Stand up `src/renderer/src/codemirror/` with an `EditorView` factory, settings-driven reconfiguration, document registry, and lazy language loading. No UI conversion yet — Monaco keeps running untouched in this card.

### Scope
- Install `@codemirror/{state,view,language,autocomplete,commands,search,lint,merge}` + `@codemirror/lang-*` (javascript/TS, json, css, html, markdown, yaml, python, rust, vue, sass) + `@codemirror/legacy-modes` (shell) + `@lezer/highlight`.
- `codemirror/createEditor.ts` — EditorView factory with one Compartment per settings cluster (font/display, behavior, wrap, language, theme slot); subscribe to `useSettingsStore` and dispatch `Compartment.reconfigure` — never recreate the view. Include a `ResizeObserver` (CM has no `automaticLayout`).
- `codemirror/docRegistry.ts` — port `src/renderer/src/monaco/modelRegistry.ts` semantics: path↔doc map, refcounts, language detection on first acquire, unchanged cross-instance dedup. Engine-agnostic API (`acquireDoc`, `releaseDoc`, `getDocForPath`, `pathForDoc`).
- `codemirror/languages.ts` — extension-to-language map with lazy dynamic imports; mirror `LANG_ALIASES` coverage from `src/renderer/src/utils/shiki.ts`.
- `codemirror/completion.ts` — completion-source composition (word source now; LSP/wiki/snippets slot in later). Document the async ghost-text provider contract (debounce/cancel) per [[spec-codemirror-editor]] §3 — contract only, no implementation.
- Map existing `editor.*` keys → extensions per spec §5 (no schema changes in this card).

### Verify
- Unit: docRegistry acquire/release/refcount + language detection (vitest — keep it electron-free, [[vitest-no-electron-stub]]).
- A scratch harness (temporary route or test panel) mounts an editor, edits, settings changes (font size, wrap, tab size) apply live without view recreation.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Foundation — blocks all other WS15 cards. Work on `experiment/codemirror-editor` (worktrees must be cut from this branch, not main). Push → in-review. Context: [[spec-codemirror-editor]].
