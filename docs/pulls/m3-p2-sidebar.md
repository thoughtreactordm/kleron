# Build ChatSidebar component with conversation list and pin sorting

**Branch:** `m3/p2-sidebar`
**Card:** https://www.notion.so/Build-ChatSidebar-component-with-conversation-list-and-pin-sorting-352735a359b28192a5fae439f989d7d7
**Phase:** P2: Multi-Chat & Sidebar

## Summary

Adds a collapsible sidebar inside ChatPanel that lists all conversations from SQLite, supports pinning, conversation switching, new chat creation, and last-session restore.

- **ChatSidebar component** — New `ChatSidebar.vue` renders a flat conversation list inside ChatPanel with agent icon, title, relative timestamp, and pin indicator per entry. Includes loading spinner, empty state, toggle button, "New Chat" button, and a draggable resize handle.
- **Conversation persistence wiring** — Chat store now loads conversations from SQLite on init, creates/updates conversation records on message send, and persists the active conversation ID across restarts via electron-store.
- **Sidebar state management** — Chat store extended with `sidebarOpen`, `conversations`, `loadConversations()`, `selectConversation()`, and `newConversation()` actions. Pinned conversations sort to top, non-pinned sort by recency.
- **Non-blocking persistence** — Message submission no longer blocks on conversation persistence failures; errors are logged but don't prevent chat flow.
- **Native module rebuild** — better-sqlite3 rebuilt for the correct Electron ABI to fix runtime binding errors.

## Files Changed

- `package.json` — Added better-sqlite3 rebuild script for Electron ABI compatibility
- `src/renderer/src/components/chat/ChatSidebar.vue` — New component: collapsible sidebar with conversation list, pin sorting, resize handle, loading/empty states
- `src/renderer/src/components/chat/ChatMessageItem.vue` — Minor adjustments for sidebar integration
- `src/renderer/src/stores/chat.ts` — Added sidebar state, conversation list management, SQLite load/select/create actions, last-active restore
- `src/renderer/src/views/Chat.vue` — Integrated ChatSidebar into ChatPanel layout with toggle, select, and new-chat event wiring

## Test Plan

- [ ] Sidebar renders inside ChatPanel with correct layout (toggle open/closed)
- [ ] Conversations load from SQLite on mount (verify list populates)
- [ ] Pinned conversations appear at the top of the list with a pin icon
- [ ] Non-pinned conversations are sorted by most recent (updatedAt descending)
- [ ] Sidebar toggle button opens and closes the sidebar
- [ ] Empty state renders when no conversations exist; loading state shows while fetching
- [ ] Click a conversation entry to load its messages and see it highlighted as active
- [ ] "New Chat" button creates a new conversation and switches to it
- [ ] Close and reopen the app — the last-active conversation restores automatically
