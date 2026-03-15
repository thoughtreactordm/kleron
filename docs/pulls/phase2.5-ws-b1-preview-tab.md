# WS-B-1: Preview Tab Model

**Branch:** `phase2.5/ws-b1-preview-tab`
**Card:** https://www.notion.so/323735a359b2810dbe84d681761fb635
**Phase:** 2.5 — QoL and Polish Pass #1

## Summary

Introduces the VSCode-style preview tab pattern to Code view: single-clicking a file opens it as a temporary, italic-labeled tab that is replaced when another file is clicked, and pins automatically on double-click, keydown, or tab header click.

- **`CodeTab` type extension** — Added `preview: boolean` to the `CodeTab` interface in `types/code.ts`. All new tabs default to `preview: false`; the flag drives both store logic and label styling.
- **`codeStore.openFile` preview logic** — The action now accepts `options?: { preview?: boolean }`. If `preview: true` and a preview tab already exists, it is replaced in-place at the same index (preserving tab position). If the target file is already open as a pinned tab, it is activated without replacement. If it is already open as a preview, it is either pinned or simply activated depending on the call.
- **`codeStore.pinTab`** — New action that sets `preview = false` on the target tab, converting it from temporary to permanent.
- **Single vs double-click in `FileTreeNode.vue`** — A 200 ms click timer distinguishes single-click (calls `openFile` with `preview: true`) from double-click (calls `openFile` with `preview: false`). The timer is cleared on unmount to prevent stale callbacks. Directory toggle is unaffected.
- **Italic preview label in `CodeView.vue`** — Preview tabs receive `ui: { label: 'italic opacity-60' }` on their `TabsItem`, rendering the filename in italics. `onTabSelect` now calls `pinTab` when the selected tab is a preview, so clicking the tab header pins it.
- **Pin on keydown in `CodeTab.vue`** — `editor.onKeyDown` fires `codeStore.pinTab` whenever a key is pressed inside a preview tab's Monaco editor, converting it to pinned on first interaction.
- **`useFileOpen` and `FileExplorer` threading** — The `preview` option is threaded from `FileExplorer.onFileClick` → `useFileOpen.openFile` → `codeStore.openFile` so the full file-open routing path (md → Spec, diff → Review, otherwise → Code) remains centralised.

## Files Changed

- `src/renderer/src/types/code.ts` — Added `preview: boolean` to `CodeTab` interface
- `src/renderer/src/stores/code.ts` — Updated `openFile` with preview/pin logic; added `pinTab` action
- `src/renderer/src/composables/useFileOpen.ts` — Added `options?: { preview?: boolean }` param and explicit return type
- `src/renderer/src/components/FileExplorer.vue` — `onFileClick` passes `preview` flag; `doOpenFile` forwards options
- `src/renderer/src/components/FileTreeNode.vue` — Single/double-click timer; updated `onFileClick` inject signature; `onUnmounted` timer cleanup
- `src/renderer/src/views/CodeView.vue` — Preview tab italic label via `ui.label`; `onTabSelect` pins preview on click
- `src/renderer/src/components/code/CodeTab.vue` — `editor.onKeyDown` pins preview tab on first keystroke

## Test Plan

- [ ] Single-click a file in the Explorer → opens as a preview tab with an italic label
- [ ] Single-click a second file → replaces the first preview tab (not a second tab)
- [ ] Double-click a file → opens as a pinned tab (non-italic label)
- [ ] Type any key inside a preview tab → label becomes non-italic (tab is pinned)
- [ ] Click the tab header of a preview tab → label becomes non-italic (tab is pinned)
- [ ] Verify only one preview tab exists at any time across multiple single-clicks
- [ ] Open a pinned tab, then single-click another file → pinned tab is not replaced; preview opens alongside it
