---
taskId: 01KYGTBDQJZGCNMRD4ZC94M2AF
title: Editor command registry + palette/keybinding integration
status: in-progress
priority: medium
labels:
  - editor
  - renderer
  - codemirror
  - palette
workstream: WS15
workstreamId: WS15-4
dependsOn:
  - 01KYGTATN5PR7RT3PG0RT1W8ER
effort: medium
order: 1
created: '2026-07-27T03:36:59.889Z'
updated: '2026-07-27T17:29:44.343Z'
---
**Agent:** _tbd_ (effort: medium) · one registry, three consumers: keymaps, command palette, store dispatch.

**Goal:** A single editor-command registry (`{id, label, category, keybinding?, run(view)}`) generates the CM keymap, auto-populates the command palette with shortcut hints, and replaces the Monaco action-ID plumbing. Every editor command becomes palette-searchable for free.

### Scope
- `codemirror/commandRegistry.ts` — registry + `Prec.high(keymap.of(...))` generation. Seed with: goto line, fold/unfold/fold-all, format document, toggle wrap, select-all-occurrences, add-cursor-above/below, move/copy line, toggle comment, indent/outdent, transform case, plus LSP commands (go-to-definition/references/symbol) as registered-but-disabled until WS15-6 lands.
- `src/renderer/src/composables/useEditorCommands.ts` — rebuild on the registry; delete `src/renderer/src/monaco/editorNavActions.ts` mapping.
- `src/renderer/src/stores/code.ts` — `runEditorAction(monacoActionId)` → `runEditorCommand(id)`; update `src/renderer/src/components/CommandPalette.vue` call sites (Editor Actions category renders from the registry with keybinding hints).
- Standing-policy audit: every registry command with a keybinding appears in the palette; shortcut list in settings/docs updated.

### Verify
- Palette → Editor Actions lists all registry commands with shortcut hints; each executes against the focused editor.
- Keybindings fire in-editor; no collisions with app-level `defineShortcuts`.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS15-3. Push → in-review. Context: [[spec-codemirror-editor]] §2 full-registry decision.
