# Add sidebar context menu and inline title editing

**Branch:** `m3/p2-context-menu`
**Card:** https://www.notion.so/352735a359b281c7a3aad9beed042ea0
**Phase:** P2: Multi-Chat & Sidebar

## Summary

Adds a right-click context menu and inline title editing to sidebar conversation entries, with rename and delete actions persisted to SQLite via IPC.

- **Context menu** — Each sidebar entry is wrapped in `UContextMenu`; right-clicking shows a grouped menu with Rename, Export (disabled placeholder), and Delete. Delete sets a `confirmDeleteId` to trigger an inline confirmation UI before calling `chatStore.deleteConversation()`.
- **Inline title editing** — Double-clicking a title span or choosing Rename from the context menu enters edit mode (`editingId` / `editTitle` reactive state). Enter or blur commits the change via `chatStore.renameConversation()`; Escape cancels without saving.
- **`renameConversation` store action** — Added to `chat.ts`; calls `window.api.chatUpdateConversation(id, { title })` to persist the new title to SQLite and updates the in-memory `conversations` list.

## Files Changed

- `src/renderer/src/components/chat/ChatSidebar.vue` — context menu wrapper, inline edit input, confirm-delete UI, and supporting reactive state/handlers
- `src/renderer/src/stores/chat.ts` — added `renameConversation` action

## Test Plan

- [ ] Right-click a conversation in the sidebar — context menu appears with Rename, Export (disabled), and Delete
- [ ] Click Rename — title becomes an editable input pre-filled with the current title
- [ ] Type a new title and press Enter — title updates in the sidebar and persists after reload
- [ ] Enter inline edit mode and press Escape — title reverts to original, no IPC call made
- [ ] Double-click a conversation title — enters inline edit mode
- [ ] Click Delete — inline confirmation appears; confirm — conversation is removed from sidebar and deleted from SQLite
- [ ] Click Delete then cancel (✕) — conversation is not removed
- [ ] Export item is visible but disabled (no action on click)
