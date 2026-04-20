# Wire explorer markdown file clicks to MarkdownPanel

**Branch:** `m1/wsd-explorer-wiring`
**Card:** https://www.notion.so/344735a359b28142a8ecf2d12ae99b33
**Phase:** M1 — The Pivot (WS-D: MarkdownPanel)

## Summary

Ensures all file-creation paths in the explorer route through `useFileOpen`, so newly created `.md` files open in MarkdownPanel instead of the code editor.

- **FileExplorer root create** — Replaced direct `codeStore.openFile` call in `commitRootCreate` with the centralized `openFile` from `useFileOpen`, which routes `.md` files to MarkdownPanel. Removed unused `languageFromExt` import.
- **FileTreeNode subdirectory create** — Replaced direct `codeStore.openFile` call in `commitCreate` with the `onFileClick` inject, which delegates to `useFileOpen` in FileExplorer. Normal file clicks and the "Open in Code Editor" context menu action are unaffected.

## Files Changed

- `src/renderer/src/components/FileExplorer.vue` — Replaced `codeStore.openFile` in `commitRootCreate` with `openFile` from `useFileOpen`; removed unused `languageFromExt` import
- `src/renderer/src/components/FileTreeNode.vue` — Replaced `codeStore.openFile` in `commitCreate` with `onFileClick` inject to route through centralized file-open logic

## Test Plan

- [ ] Click a `.md` file in the file explorer — verify it opens in MarkdownPanel
- [ ] Click a `.md` file when MarkdownPanel is closed — verify the panel opens automatically and the file loads
- [ ] Verify MarkdownPanel activates/focuses in its slot when opening a file
- [ ] Click a non-markdown file (e.g. `.ts`, `.json`) — verify it opens in the code editor as before
- [ ] Create a new `.md` file via the root-level "New File" action — verify it opens in MarkdownPanel
- [ ] Create a new `.md` file via a subdirectory context menu — verify it opens in MarkdownPanel
- [ ] Create a new non-markdown file — verify it opens in the code editor
- [ ] Verify the file path is shown in the MarkdownPanel tab title
