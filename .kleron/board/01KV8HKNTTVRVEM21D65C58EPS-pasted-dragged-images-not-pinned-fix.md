---
taskId: 01KV8HKNTTVRVEM21D65C58EPS
title: Pasted/dragged images not pinned (fix)
status: in-progress
priority: medium
labels:
  - renderer
  - chat
  - context-cards
  - bug
workstream: WS10
workstreamId: WS10-3
effort: medium
order: 0
created: '2026-06-16T15:43:12.217Z'
updated: '2026-07-25T18:47:51.151Z'
---
**Agent:** _tbd_ (effort: medium) · Clipboard-paste + browser-drag images (blobs, no real path) fail to pin; write blob to a persistent attachments store.

**Goal:** Pin clipboard/browser-drag images as context cards that survive chat reload (chats persist in SQLite). OS-file drag already works; extend to blobs.

### Scope
- `src/renderer/src/composables/useFileDrop.ts:143-200` — in the drop handler, detect blob vs real-path; for blobs call a new `window.api.writeAttachmentBlob(blob, filename)`.
- New `src/main/ipc/attachmentsIpc.ts` — `writeAttachmentBlob(buf, filename): Promise<string>` writes to a persistent attachments dir (e.g. under app data / `.kleron/attachments/`), UUID filenames, returns path.
- Paste handler in `Chat.vue:136` — detect clipboard image blob, write via IPC, add as context card.
- `src/renderer/src/stores/contextCards.ts:44-132` — verify image cards persist by id and survive reload.

### Verify
- Paste screenshot + browser-drag image → both pin as context cards; survive chat reload.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
None. Push → in-review. Context: [[pre-1-0-backlog-triage]].
