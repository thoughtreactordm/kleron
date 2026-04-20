# Refactor Spec.vue to accept arbitrary file paths

**Branch:** `m1/wsd-markdown-panel`
**Card:** https://www.notion.so/344735a359b28115b6bed406edacbd4b
**Phase:** M1 — The Pivot (WS-D: MarkdownPanel)

## Summary

Replaces the MarkdownPanel placeholder with a real WYSIWYG markdown editor that accepts arbitrary file paths, generalizing the former Spec.vue for use as a panel-based markdown editor.

- **MarkdownPanel component** — Rewrote the placeholder `MarkdownPanel.vue` with the full multi-tab UEditor from Spec.vue, wrapped in DockviewProviders. Retains SpecToolbar with all formatting and kickoff controls. Shows filename in tab labels and a filepath bar below the toolbar for the active file.
- **useMarkdownPanel composable** — New composable (following the useEditorPanel pattern) providing `openFile(path)` and `ensureVisible()` for programmatic file opening with automatic panel visibility management in the dockview layout.
- **PanelHost wiring** — Replaced PanelPlaceholder import with real MarkdownPanel so the dockview component registry resolves `markdownPanel` to the actual editor.
- **Explorer integration** — Updated `useFileOpen.ts` to route `.md` file clicks through `useMarkdownPanel`, ensuring the panel is activated/added when opening markdown files from the file explorer.

## Files Changed

- `src/renderer/src/components/panels/MarkdownPanel.vue` — Rewrote from single-line placeholder to full WYSIWYG editor panel with multi-tab support, SpecToolbar, filepath bar, and unsaved-changes confirmation
- `src/renderer/src/composables/useMarkdownPanel.ts` — New composable for opening files and ensuring panel visibility in the dockview layout
- `src/renderer/src/components/layout/PanelHost.vue` — Swapped PanelPlaceholder import for real MarkdownPanel component
- `src/renderer/src/composables/useFileOpen.ts` — Switched from useSpecFiles.openDoc to useMarkdownPanel.openFile for .md files

## Test Plan

- [ ] Open a `.md` file from the file explorer — verify it opens in the MarkdownPanel with WYSIWYG editing
- [ ] Confirm toolbar formatting controls (bold, italic, code, headings, bullet list) work on the opened file
- [ ] Verify the file path is displayed below the toolbar for the active tab
- [ ] Edit the file, confirm dirty indicator (●) appears in the tab label
- [ ] Save the file and verify it writes to the original file path (not docs/specs/)
- [ ] Open multiple `.md` files and verify tab switching works correctly
- [ ] Close a dirty tab and verify the unsaved-changes confirmation modal appears
- [ ] Switch layout presets — verify MarkdownPanel appears in Planning preset
- [ ] Verify kickoff controls in SpecToolbar remain functional
