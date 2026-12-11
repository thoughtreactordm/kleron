---
title: 'Spec: Agents Panel 3.0 & Overlay Chat Sidebar'
created: '2026-12-11T00:35:00.000Z'
updated: '2026-12-11T02:11:00.000Z'
---
# Spec: Agents Panel 3.0 & Overlay Chat Sidebar

**Status:** Draft — Design Locked, 2026-12-10.  
**Source:** [[0-29-0-bug-fixes-tweaks-and-qol]] (Enhancements → Agents Panel 3.0).  
**Related:** [[spec-agents-panel-density]], [[spec-agent-mode]], [[spec-hub]], [[spec-experience-modes]].

---

## 1. Why

Long-running multi-chat workflows currently spill into one flat list across both `AgentsPanel.vue` and `ChatSidebar.vue`:
- There is no way to bundle related chats (e.g., all chats for a feature, a bug hunt, or an exploration) and keep them pinned together at the top.
- Opening several related chats forces manual Dockview tab arranging instead of co-docking them into one tabbed panel group.
- `ChatSidebar.vue` pushes the chat column horizontally on open (`flex` sibling in `Chat.vue`), causing jarring layout reflow across messages and code blocks, and stays open after picking a chat.

---

## 2. Locked Design Decisions

| # | Decision | Details |
|---|---|---|
| **AP1** | **Folder model, per-project SQLite & pins** | A conversation belongs to **0 or 1** group (`conversations.group_id`). Groups live in the `chat.db` that already holds the conversations: one per project (PM root) at `<userData>/chat/<sha256(path)[0:16]>/chat.db` (`ChatDatabase.ts:35–45`); Hub chats map to the `SCRATCH_PROJECT_KEY` DB (`chatDbRouting.ts:19, 63`). Never git-tracked. Deleting a group ungroups its chats (never deletes conversations; `foreign_keys = ON` is already set at `ChatDatabase.ts:84`, so `ON DELETE SET NULL` works). **Relationship to `conversations.pinned` (locked):** pins stay as **within-section pins** (`ORDER BY pinned DESC, updated_at DESC` inside each Group and inside Ungrouped), preserving existing pins with zero migration loss. |
| **AP2** | **AgentsPanel section order** | `Needs input` (existing label, `AgentsPanel.vue:292–299`; pinned top so blocked chats are never hidden) → **Pinned Chat Groups** (ordered by user drag order, collapsible) → **Ungrouped** (`Running`, `Idle`, `History`). Grouped chats live inside their group and do not duplicate into Ungrouped `Running`/`History` (only bubbling into `Needs input` if awaiting user input/permission). **Collapsed running chats (locked):** collapsed groups stay genuinely collapsed to keep clutter down, surfacing a live pulsing `N running` pill on the group header; only `Needs input` bubbles out to the top section. |
| **AP3** | **Icons, emoji & drag organization** | Each group has a name, an optional **Lucide icon** OR **Emoji** (plus optional semantic accent color), `sortOrder`, and persisted `collapsed` state. Users can drag to reorder groups, drag chats into/between groups, and drag a chat out to Ungrouped. |
| **AP4** | **Co-docking & Open All** | Opening any chat in group $G$ checks whether any other chat from $G$ is already open in a main-grid Dockview group; if so, it docks as a tab **in that same Dockview group** and focuses it. If none are open yet, it opens via `resolvePosition(api, 'center')` (never on an edge rail). The "same group as a sibling chat" check is a **new rung inside the `resolvePosition` ladder** (`layout.ts:389`), not a separate helper that places panels with `referenceGroup` itself — AGENTS.md requires every programmatic open to go through that ladder. **Open all** on a group opens every chat in $G$ into one tabbed main-grid panel group. |
| **AP5** | **Auto-allowed self-grouping MCP tools** | Expose auto-allowed Kleron MCP tools (`kleron_chat_group_list`, `kleron_chat_group_create`, `kleron_chat_group_assign`) with **self-grouping scope**: a chat can inspect groups, create a group (with name + optional Lucide icon or emoji), and assign or remove **its own** `conversationId` without prompting. |
| **AP6** | **Overlay ChatSidebar (shared with Hub)** | Upgrade `ChatSidebar.vue` visually to share the exact same Groups + Ungrouped model as `AgentsPanel`. Mount it as an **overlay drawer** (`position: absolute` inside `Chat.vue`'s relative container, subtle backdrop, zero reflow of chat content) that **auto-closes** on chat selection, `Escape`, or backdrop click — working identically in spaces and Hub chat. |
| **AP7** | **Wide table mode parity** | In `AgentsPanel`'s wide `AgentRunTable.vue` (`@5xl` container query, 64rem — `AgentRunTable.vue:478–479`), surface a `Group` column (icon/emoji + group pill, sortable/filterable) without breaking existing 6-stat strip and tabs. |

---

## 3. Data Shapes & SQLite Migration (`chat.db` `025`)

### 3.1 SQLite Migration (`src/main/services/migrations/sql/025_chat_groups.sql`)
```sql
CREATE TABLE IF NOT EXISTS chat_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon_kind TEXT NOT NULL DEFAULT 'lucide', -- 'lucide' | 'emoji'
  icon_value TEXT NOT NULL DEFAULT 'i-lucide-folder',
  color TEXT,                               -- optional semantic token ('primary' | 'emerald' | 'amber' | 'rose' | 'violet' | 'sky')
  sort_order INTEGER NOT NULL DEFAULT 0,
  collapsed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

ALTER TABLE conversations ADD COLUMN group_id TEXT REFERENCES chat_groups(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_conversations_group_id ON conversations(group_id);
```

### 3.2 Shared Types (`src/shared/chatDb.ts`)
```ts
export type ChatGroupIconKind = 'lucide' | 'emoji'

export interface ChatGroup {
  id: string
  name: string
  iconKind: ChatGroupIconKind
  iconValue: string
  color?: string | null
  sortOrder: number
  collapsed: boolean
  createdAt: number
  updatedAt: number
}

// Extend ConversationSummary:
// groupId?: string | null
```

### 3.3 IPC Contract (`src/preload/domains/` + `src/main/ipc/chatHandlers.ts`)
- `chat:listGroups` → `ChatGroup[]`
- `chat:createGroup` (`{ name, iconKind?, iconValue?, color? }`) → `ChatGroup`
- `chat:updateGroup` (`id`, `{ name?, iconKind?, iconValue?, color?, collapsed? }`) → `ChatGroup`
- `chat:reorderGroups` (`orderedIds: string[]`) → `void`
- `chat:deleteGroup` (`id: string`) → `void` (SQLite `ON DELETE SET NULL` returns chats to ungrouped)
- `chat:setConversationGroup` (`conversationId: string`, `groupId: string | null`) → `void`
- Main → renderer push event `chat:groups-changed` so MCP self-grouping immediately refreshes `AgentsPanel` and `ChatSidebar`.

---

## 4. MCP Tools (Self-Grouping)

Registered in `src/main/kleron-tools/chatGroups.ts` and exported in `KLERON_TOOLS` (`src/main/kleron-tools/index.ts`). All three omit `gateOr` (auto-allowed, matching `kleron_task_update` / `kleron_chat_search`):

1. `kleron_chat_group_list`: returns `{ groups: Array<{ id, name, iconKind, iconValue, chatCount }>, currentGroupId: string | null }` for the calling conversation's space (or Hub if `ctx.hub`).
2. `kleron_chat_group_create`: `{ name: string, iconKind?: 'lucide' | 'emoji', iconValue?: string, assignSelf?: boolean }` — creates group (or reuses existing case-insensitive match by name to prevent duplicate spam) and optionally assigns `ctx.conversationId` to it.
3. `kleron_chat_group_assign`: `{ groupId: string | null }` — moves `ctx.conversationId` into `groupId` (or ungroups when `null`). Strictly scoped to `ctx.conversationId` (cannot move other chats).

---

## 5. Layout & Docking Behavior (`src/renderer/src/stores/layout.ts`)

- **Co-docking (`openConversationInGroup(convId, groupId)` as a thin entry point; placement lives in `resolvePosition`):**
  - Only active when `chat.allowMultipleChats` is true (Nimble / Advanced; `metadata.ts:1177`); in Lite single-chat mode, falls back cleanly to `replaceChatZoneConversation(convId)` (`layout.ts:1803`).
  - Add a **chat-group affinity rung** at the top of the `resolvePosition` ladder for `chat:*` panels: scan main-grid Dockview groups (never rails or popouts) for any open `chat:<otherId>` panel whose conversation has `other.groupId === groupId`, and return that Dockview group as the target.
  - If no sibling is open, the ladder continues to its normal `'center'` resolution. No code outside the layout store calls `api.addPanel` or sets `referenceGroup` directly.
- **Open all chats in group (`openChatGroup(groupId)`):**
  - Collects all conversations in `groupId` (ordered by recency/pin, capped with a confirmation dialog if > 8 chats to protect tab strip legibility).
  - Opens the first chat via `openConversationInGroup` to establish/reuse the target main-grid Dockview group, then docks the remaining chats as tabs into that same group.
  - Works in both **Editor Mode** and **Chat Mode** (in Chat Mode, if the group opens in the center chat zone, multiple `chat:*` tabs live cleanly inside the chat zone or split beside it per `allowMultipleChats`).

---

## 6. UI Surfaces (Nuxt UI v4 First)

### 6.1 Shared Group Store & Picker (`src/renderer/src/stores/chat/groups.ts`)
- Single Pinia slice inside `useChatStore` backing **both** `AgentsPanel` and `ChatSidebar` (zero duplicated state).
- Reusable `ChatGroupIconPicker.vue` (`UPopover` with two `UTabs`: **Icons** [curated searchable Lucide icon grid] and **Emoji** [curated + free-input emoji picker], plus semantic color swatches).
- Reusable group header row (`ChatGroupHeader.vue`) with:
  - Collapse chevron, Lucide/Emoji badge, group name, chat count, live status dots (`warning` if any member needs input, pulsing `primary`/`success` if any member is running) visible especially when collapsed.
  - Hover/context menu (`UContextMenu` / `UDropdownMenu`): **Open all**, **New chat in group**, **Rename**, **Icon & color**, **Delete group**.

### 6.2 AgentsPanel 3.0 (`src/renderer/src/components/panels/AgentsPanel.vue`)
- Header gains a `+ Group` `IconButton` beside search.
- Section order:
  1. `Needs input` (only when non-empty; shows group pill next to chat title if the blocked chat belongs to a group)
  2. **Groups** (pinned section; supports HTML5 drag-and-drop to reorder groups and drop `AgentRunRow` items onto a group header/body; dragging to the Ungrouped section clears `groupId`). Reuse `useOrderedGroups.ts` (native HTML5 DnD, already used by `SettingsRouting.vue`) rather than writing a new drag composable.
  3. **Ungrouped** (`Running`, `Idle`, `History` — existing collapsing & pagination preserved)
  - There is no `Detached` section today; don't add one in this workstream.
- Clicking a grouped chat calls `openConversationInGroup`.

### 6.3 Overlay ChatSidebar (`src/renderer/src/components/chat/ChatSidebar.vue` & `Chat.vue`)
- Visual refresh using Nuxt UI primitives: search input (`UInput`), `+ New chat` & `+ Group` actions, collapsible **Groups** pinned to top (matching `AgentsPanel` icons/emoji, status dots, and `Open all` action when multi-chat is enabled), followed by **Recent** (ungrouped) conversations.
- **Overlay mount in `Chat.vue`:**
  - Parent chat container gets `relative overflow-hidden`.
  - `ChatSidebar` renders as an absolute left overlay (`inset-y-0 start-0 z-30 w-72 max-w-[85%] bg-default/95 backdrop-blur-md border-e border-default shadow-xl`) paired with a clickable dimmed backdrop (`inset-0 z-20 bg-default/40`).
  - No horizontal push/reflow of `ChatMessageList` or composer.
  - Selecting a chat (or clicking `+ New chat`, pressing `Escape`, or clicking the backdrop) immediately closes the overlay. The store only has `toggleSidebar()` today (`stores/chat/conversations.ts:201–202`, state `sidebarOpen` in `stores/chat/state.ts:723`); add an explicit `setSidebarOpen(open)` beside it rather than calling toggle from close paths.
  - Before hand-rolling the drawer, check whether `USlideover` / `UDrawer` can mount inside the chat container (non-portalled) — Golden Rule 2. If hand-rolled, it must also trap focus while open, set `aria-modal`, and return focus to the toggle on close.
  - Applies uniformly wherever `<Chat show-sidebar />` mounts (space chat zone AND Hub chat).

### 6.4 Palette, Shortcuts & Experience Modes
- **Command Palette:** `Chat: New Group`, `Chat: Open Group…`, `Chat: Toggle Chat Sidebar`.
- **Experience Modes (`minTier`):**
  - Chat Groups in `ChatSidebar` (organization): `lite` (useful even with 1 open chat).
  - Multi-chat co-docking & "Open all": gated by existing `chat.allowMultipleChats` (`nimble`).
  - `AgentsPanel`: existing `nimble` tier unchanged.

---

## 7. Proposed Workstream & Card Cut

Suggested Workstream: **WS57 — Agents Panel 3.0** (integration branch: `ws57/integration` cut from `0-29-0/integration`, card branches `ws57/<slug>`).

| Order | Card | Scope |
|---|---|---|
| 1 | **WS57-1: Chat groups schema, ChatDatabase & IPC** | `025_chat_groups.sql`, `ChatDatabase.ts`, `src/shared/chatDb.ts`, `chatHandlers.ts`, preload + store slice `stores/chat/groups.ts` + unit tests |
| 2 (parallel) | **WS57-2: Group co-docking & Open All in layout store** | `stores/layout.ts` (`openConversationInGroup`, `openChatGroup`) + tests + Command Palette entries |
| 2 (parallel) | **WS57-3: Self-grouping MCP tools** | `src/main/kleron-tools/chatGroups.ts`, `KleronMcpService` broadcast `chat:groups-changed` + unit tests |
| 2 (parallel) | **WS57-4: Shared group chrome & icon/emoji picker** | `ChatGroupIconPicker.vue`, `ChatGroupHeader.vue`, drag-and-drop composable |
| 3 (after 2,4) | **WS57-5: AgentsPanel 3.0 & AgentRunTable group column** | `AgentsPanel.vue`, `AgentRunRow.vue`, `AgentRunTable.vue` |
| 3 (after 2,4) | **WS57-6: Overlay ChatSidebar overhaul (Spaces + Hub)** | `ChatSidebar.vue`, `Chat.vue` overlay mount, auto-close on select/Escape/backdrop, DOM tests |
