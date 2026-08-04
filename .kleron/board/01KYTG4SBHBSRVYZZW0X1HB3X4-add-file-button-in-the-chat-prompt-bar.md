---
taskId: 01KYTG4SBHBSRVYZZW0X1HB3X4
title: Add-file button in the chat prompt bar
status: todo
priority: medium
labels:
  - renderer
  - chat
  - context-cards
workstream: WS16
workstreamId: WS16-9
effort: low
order: 27
created: '2026-07-30T21:51:00.976Z'
updated: '2026-07-30T21:51:00.976Z'
---
**Agent:** _tbd_ (effort: low) · files can only get into chat by dragging them; there is no button.

**Goal:** A button in the prompt bar opens the OS file picker and pins the chosen file(s) exactly as a drag-and-drop would — same context card, same preview, same send behavior.

### Current state (verified)
- `Chat.vue` already wires OS file drop and paste: `const { isFileDragOver, onFileDragEnter, onFileDragOver, onFileDragLeave, onFileDrop, onPaste } = useFileDrop()` (`:690`), bound at `:37`, `:39`, `:152`.
- `useFileDrop.ts` owns the whole conversion: a `TEXT_EXTENSIONS` allowlist, `downscaleImageDataUrl` for images, and it pushes into `useContextCardsStore`. **This is the function to reuse** — the picker path must not grow a second, subtly different file→card conversion.
- Context card kinds already include `file`, `image`, `pasted-text` and others (`contextCards.ts` `LABEL_MAP`).
- `dialog.showOpenDialog` is already used in main at `projectHandlers.ts:84` (project folder picker) — the IPC pattern to copy, but a **new channel** is needed since that one is directory-scoped.

### Scope
- New IPC: a file-picker channel in main (`showOpenDialog` with `properties: ['openFile', 'multiSelections']`, no directory mode) returning absolute paths. Preload bridge alongside it.
- Export a shared `addFilesByPath(paths: string[])` from `useFileDrop.ts` (or a sibling) that both the drop handler and the new button call. Drop handling must be refactored *onto* it, not duplicated beside it.
- Prompt-bar button using Nuxt UI semantics ([[nuxt-ui-no-scoped-css]]) — paperclip/plus icon, sized to match the existing prompt-bar controls, with a tooltip.
- Binary/unsupported files: the existing `TEXT_EXTENSIONS` allowlist plus image handling defines what's supported. A picked file outside both should produce a clear toast, not a silent drop or a garbage card.
- Multi-select adds one card per file.
- Standing policy: a command palette entry ("Chat: Add file…") and a keyboard shortcut ship with this card.

### Verify
- Button opens the native picker; selecting a text file pins a card identical to the drag-drop result (compare the card objects, not just the visuals).
- Multi-select pins several cards.
- Picking an image pins an image card, downscaled the same way a dropped image is.
- Picking an unsupported binary shows a clear message.
- Cancelling the dialog is a no-op.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Touches `src/main/ipc/` and preload — serialize against other cards adding IPC handlers. Branch `ws16/chat-add-file`. Push → in-review.
