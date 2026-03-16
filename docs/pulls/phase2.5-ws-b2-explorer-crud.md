# WS-B-2: File Explorer CRUD + Directory Context Menu

**Branch:** `phase2.5/ws-b2-explorer-crud`
**Card:** https://www.notion.so/323735a359b2814998d1ee84e609e587
**Phase:** Phase 2.5 — QoL and Polish Pass #1

## Summary

Adds file and folder creation, renaming, duplication, and deletion to the File Explorer via new IPC channels, inline inputs, and context menus on both file and directory nodes.

- **IPC layer (fs:createFile, fs:createDir, fs:rename, fs:duplicate, fs:deleteDir)** — Five new `ipcMain.handle` handlers in `src/main/index.ts`, all path-traversal-protected via `assertWithinProject`. `fs:duplicate` appends `_001` before the extension, incrementing the suffix until the path is free. `fs:deleteDir` uses `rmSync` with `{ recursive: true }`. All are exposed through the contextBridge preload with matching type declarations.
- **Dotfiles exposed** — Removed the `.filter((e) => !e.name.startsWith('.'))` guard from `fs:readDirectory` so dotfiles and dotfolders appear in the tree. An `opacity-50` class is applied to these nodes in the renderer as a visual hint.
- **Directory context menu** — Each directory node is now wrapped in a `UContextMenu` with New File, New Folder, Rename, and Delete Folder items. New File/New Folder open an inline `<input>` inside the expanded directory; Enter commits, Escape cancels, Blur commits.
- **File context menu additions** — Rename and Duplicate items added to the existing file context menu. Rename replaces the node label with an inline `<input>` pre-filled with the current name.
- **Root-level context menu** — The tree body in `FileExplorer.vue` is wrapped in a `UContextMenu` so right-clicking any empty area shows New File / New Folder targeting the project root.
- **Delete Folder** — Directory context menu includes a Delete Folder item that reuses the existing confirm modal (with `skipDeleteConfirm` / "Don't ask again" support). Modal title is dynamic ("Delete file" vs "Delete folder") based on node type.
- **Autofocus fix** — Replaced `await nextTick(); ref?.focus()` with `setTimeout(() => ref?.focus(), 50)` across all create and rename entry points so the input reliably receives focus after the context menu has finished closing.

## Files Changed

- `src/main/index.ts` — Added `fs:createFile`, `fs:createDir`, `fs:rename`, `fs:duplicate`, `fs:deleteDir` IPC handlers; removed dotfile filter from `fs:readDirectory`
- `src/preload/index.ts` — Exposed `fsCreateFile`, `fsCreateDir`, `fsRename`, `fsDuplicate`, `fsDeleteDir` through contextBridge; fixed 6 pre-existing missing `: void` return types on inline event handler arrow functions
- `src/preload/index.d.ts` — Added type declarations for the 5 new fs methods
- `src/renderer/src/components/FileExplorer.vue` — Wrapped tree body in root `UContextMenu`; added root inline create state, `startRootCreate`, `handleRootCreateKeydown`, `commitRootCreate`, `rootContextItems`; switched to `setTimeout` for autofocus
- `src/renderer/src/components/FileTreeNode.vue` — Full context menu rework: `dirContextItems` (New File, New Folder, Rename, Delete Folder), `fileContextItems` extended with Rename and Duplicate; inline create/rename inputs with keyboard and blur handlers; `deleteDir` function; dynamic confirm modal title; `opacity-50` for dotfiles; switched to `setTimeout` for autofocus

## Test Plan

- [ ] Right-click a directory — confirm context menu shows: New File, New Folder, Rename, Delete Folder
- [ ] Right-click a file — confirm context menu shows: Open in Code Editor, Open in Review Mode, Rename, Duplicate, Delete File (Open in Review disabled when no diff exists)
- [ ] Right-click an empty area of the explorer panel — confirm context menu shows: New File, New Folder targeting the project root
- [ ] New File (directory): click New File, type a name, press Enter — file is created in the target directory and opens in Code view
- [ ] New Folder (directory): click New Folder, type a name, press Enter — folder is created and explorer refreshes
- [ ] New File / New Folder: press Escape — input is dismissed, nothing is created
- [ ] New File / New Folder: confirm the inline input is auto-focused when it appears
- [ ] Rename (file or directory): click Rename, input appears pre-filled with current name, edit and press Enter — item is renamed and explorer refreshes
- [ ] Rename: press Escape — name is unchanged
- [ ] Rename: tab away (blur) — rename commits
- [ ] Duplicate a file — creates `filename_001.ext` alongside the original; duplicate again — creates `filename_002.ext`
- [ ] Delete Folder: click Delete Folder on a non-empty directory — confirm modal appears, click Delete — folder and contents are removed
- [ ] Delete Folder: check "Don't ask again", delete another folder — no modal, folder deleted immediately
- [ ] Dotfiles (e.g. `.gitignore`) and dotfolders (e.g. `.git`) are visible in the tree with reduced opacity
- [ ] All operations (create, rename, duplicate, delete) cause the explorer to refresh without a full reload
