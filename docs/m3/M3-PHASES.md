# M3 — "Upgraded Chat" Phase Breakdown

## Dependency Graph

```
P1 (SQLite) ──→ P2 (Multi-Chat) ──┬──→ P3 (Diff Cards & Message Actions)
                                   ├──→ P4 (Response Parsing & Context Cards)
                                   ├──→ P5 (Timeline ↔ Chat Flow)
                                   ├──→ P6 (Prompt Chaining)
                                   └──→ P7 (Search, Export, Notifications & Polish)
```

P1 → P2 are sequential. P3/P4/P5/P6 can be parallelized after P2. P7 is the caboose — it layers on top of everything and ships command palette + shortcuts for the full milestone.

## Summary Table

| Phase | Name | Complexity | Dependencies | Parallelizable with |
|-------|------|-----------|-------------|---------------------|
| 1 | SQLite Persistence Layer | M | — | — |
| 2 | Multi-Chat, Sidebar & Fresh Mode | L | P1 | — |
| 3 | Diff Cards & Message Actions | M | P2 | P4, P5, P6 |
| 4 | Response Parsing & Context Cards | M | P2 | P3, P5, P6 |
| 5 | Timeline ↔ Chat Flow | L | P1, P2 | P3, P4, P6 |
| 6 | Prompt Chaining | M | P2 | P3, P4, P5 |
| 7 | Search, Export, Notifications & Polish | M | P1, P2, P5 | — |

---

## Phase 1: SQLite Persistence Layer

**Complexity: M**

### Features

- `better-sqlite3` integration in main process
- Database schema: `conversations`, `messages`, `message_parts` tables
- FTS5 virtual table on message content (indexed on insert)
- IPC handlers: create/read/update/delete conversations and messages
- Shared TypeScript types for `Conversation` model (as specified in spec)
- Retention logic: prune to N most recent, respect pinned immunity
- Migration infrastructure for future schema changes

### Key files likely touched

- `src/main/ipc/` — new `chatDbHandlers.ts`
- `src/shared/` — new `chatDb.ts` (shared types)
- `src/main/` — new `services/ChatDatabase.ts` (SQLite wrapper)
- `package.json` — add `better-sqlite3` dependency
- `electron.vite.config.ts` — native module config if needed

### UAT

- Conversations persist across app restart
- Messages round-trip correctly (all part types: text, thinking, tool-use, tool-result, MCQ)
- FTS5 index returns results for inserted message content
- Pruning removes oldest non-pinned conversations when limit exceeded
- Pinned conversations survive pruning
- Database is project-scoped (`<userData>/allurbase/chat/<projectPathHash>/chat.db`)

---

## Phase 2: Multi-Chat, Sidebar & Fresh Mode

**Complexity: L**

**Dependencies:** Phase 1

### Features

- Conversation sidebar (flat list inside ChatPanel, not a separate panel)
  - Pinned conversations stuck at top, most recent below
  - Each entry: title, agent icon, timestamp
  - Right-click: Rename, Pin/Unpin, Export, Delete
- Tab-based multiple simultaneous conversations in ChatPanel
- Create new conversation / switch between conversations / close conversation
- Fresh mode toggle (next to FAFO button) — every send starts a new conversation
- LLM-generated conversation titling (via Ollama, after first agent response)
- User title override (inline edit in sidebar/tab header)
- Agent switch warning when breaking resume session chain
- `agentIcon` shifts to "multi" icon when multiple agents used in one conversation
- Settings: `chat.maxConversations`, `chat.freshMode`

### Key files likely touched

- `src/renderer/src/views/Chat.vue` — major restructure (tabs, sidebar integration)
- `src/renderer/src/components/chat/` — new `ChatSidebar.vue`, `ChatTab.vue`
- `src/renderer/src/stores/chat.ts` — multi-conversation state (conversations array, active conversation, sidebar state)
- `src/renderer/src/composables/useKickoff.ts` — conversation-aware prompt building
- `src/shared/settings/schema.ts` — new setting keys
- `src/renderer/src/views/Settings.vue` — new setting UI controls

### UAT

- Can create, switch, and close multiple conversations
- Sidebar shows correct order (pinned first, then recency)
- Right-click context menu works (rename, pin, delete)
- Fresh mode creates a new conversation on every send
- Title auto-generates after first agent response
- Title is inline-editable
- Agent switch warning appears when switching agents in a Tier 1 session
- Agent icon becomes "multi" when second agent is used in a conversation
- Conversations load from SQLite on app restart with full message history
- Settings controls appear and function in Settings.vue

---

## Phase 3: Diff Cards & Message Actions

**Complexity: M**

**Dependencies:** Phase 2

### Features

- **Copy**: Copy button on each message (full text), copy button on individual code blocks
- **Retry**: Retry button on last assistant message — re-sends preceding user message, replaces response
- **Diff cards**: `ChatDiffCard.vue` component
  - Git diff capture after each agent turn (pre-turn `HEAD` vs post-turn state)
  - First ~12 lines via `CodePreview` (Shiki) with `diff` language highlighting
  - Expand toggle for full diff
  - "Open in Editor" → `useEditorPanel.openDiff()` for Monaco side-by-side
  - Add `diff` to Shiki language loader
- **Progress estimation**: Decorate `GeneratingIndicator` with structured progress from tool-use events ("Editing 3 files... 2/3 done", "Running command...")

### Key files likely touched

- `src/renderer/src/components/chat/ChatMessageItem.vue` — copy/retry buttons
- `src/renderer/src/components/chat/` — new `ChatDiffCard.vue`
- `src/renderer/src/components/chat/GeneratingIndicator.vue` — progress decoration
- `src/renderer/src/stores/chat.ts` — retry logic, diff capture trigger
- `src/renderer/src/composables/useKickoff.ts` — git snapshot before agent turn
- `src/shared/streamEvents.ts` — progress event tracking
- Shiki config — add `diff` language

### UAT

- Copy button copies full message text to clipboard
- Code block copy button copies just that block
- Retry replaces the last assistant response with a new one
- Diff card appears after agent turns that modify files
- Diff card shows first ~12 lines with syntax highlighting
- Expand toggle reveals full diff
- "Open in Editor" opens Monaco diff view
- Progress indicator shows file-edit and command counts during streaming

---

## Phase 4: Response Parsing & Context Card Improvements

**Complexity: M**

**Dependencies:** Phase 2

### Features

- **Binary choice detection**: New `extractBinaryChoice(text)` parser
  - Conservative patterns: `(yes/no)`, `Should I...`, `Do you want me to...`, `Would you like me to...`
  - Renders as compact button pair (same visual region as MCQ)
  - Clicking auto-fills and sends response
  - Separate from `extractMCQ` — no cross-contamination
- **Skill suggestion parsing**: New `extractSkillSuggestions(text)` parser
  - Scans for `/<skill-name>` or `/<skill>:<subskill>` patterns
  - Validates against registered skill list
  - Renders as action buttons in bar above prompt input
  - Persists until next user message; running one doesn't clear the rest
- **Auto-dismiss on send**: Wire existing `autoDismissContextCards` setting + add quick toggle in context card strip
- **Quick actions**: One-click buttons on context cards (Explain, Test, Refactor, Review) — sends card + prompt
- **Image/screenshot paste**: Paste image into chat input → creates context card with preview → included in agent context for multimodal models

### Key files likely touched

- `src/renderer/src/stores/chat.ts` — binary choice detection alongside existing MCQ
- `src/renderer/src/components/chat/ChatMessageItem.vue` — binary choice buttons
- `src/renderer/src/components/chat/` — new `SkillSuggestionBar.vue`
- `src/renderer/src/views/Chat.vue` — skill suggestion bar placement, image paste handler
- `src/renderer/src/components/chat/ContextCardStrip.vue` — auto-dismiss toggle, quick actions
- `src/renderer/src/components/chat/ContextCardChip.vue` — quick action buttons
- `src/shared/contextCards.ts` — image card type support
- `src/renderer/src/composables/useKickoff.ts` — image context serialization

### UAT

- Binary choice buttons appear for "Should I..." and "yes/no" patterns but NOT for code examples or non-question text
- Clicking a binary choice sends the response
- Skill suggestions appear above input when agent mentions valid skills
- Skill buttons disappear after user sends next message
- Running a skill keeps other suggestions visible
- Auto-dismiss toggle works in context card strip
- Quick action buttons (Explain/Test/Refactor/Review) send the correct prompt with card context
- Pasting an image creates a visible context card with preview
- Image context is sent to multimodal agents; non-multimodal agents get a text note

---

## Phase 5: Timeline ↔ Chat Bidirectional Flow

**Complexity: L**

**Dependencies:** Phase 1, Phase 2

### Features

- **Elevation: Timeline → Chat**
  - Action in worktree dropdown menu at top of TimelinePanel
  - Tier 1 (Claude Code, Codex, Gemini CLI): back-populate history, next message fires `--resume <sessionId>`
  - Tier 2 (Cursor, Pi/Ollama): fresh session with full history injected as XML context
  - `TimelineEvent[]` → `ChatMessage[]` mapper (leveraging overlapping part schemas)
- **Demotion: Chat → Timeline ("Run in Background")**
  - Toggle on send button
  - Routes prompt to headless agent run visible in Timeline
  - Creates timeline session with prompt as context

### Key files likely touched

- `src/renderer/src/components/Timeline.vue` — elevation action in worktree dropdown
- `src/renderer/src/stores/timeline.ts` — elevation data extraction
- `src/renderer/src/stores/chat.ts` — receive elevated conversation, demotion routing
- `src/renderer/src/composables/useKickoff.ts` — demotion path (headless agent run)
- `src/shared/` — new `timelineChatMapper.ts` (event → message mapping)
- `src/renderer/src/views/Chat.vue` — "Run in Background" toggle on send button

### UAT

- Can elevate a completed timeline run into an interactive chat conversation
- Tier 1 agents resume with `--resume` flag on next user message
- Tier 2 agents start fresh with full history injected
- Elevated conversation appears in sidebar with correct history
- "Run in Background" sends prompt to headless run visible in Timeline
- Demoted run appears in Timeline with correct agent/worktree context

---

## Phase 6: Prompt Chaining

**Complexity: M**

**Dependencies:** Phase 2

### Features

- Queue icon on send button (next to send/background toggle)
- Click queue icon → adds current input to queue instead of sending
- Queue indicator shows count of queued prompts
- "Run Queue" fires prompts sequentially (agent finishes N, auto-fires N+1)
- Queue is editable: reorder, remove individual items, clear all
- Canceling mid-queue stops execution, preserves remaining items

### Key files likely touched

- `src/renderer/src/stores/chat.ts` or new `src/renderer/src/stores/promptQueue.ts` — queue state
- `src/renderer/src/views/Chat.vue` — queue toggle on send button, queue panel/popover
- `src/renderer/src/components/chat/` — new `PromptQueuePanel.vue`
- `src/renderer/src/composables/useKickoff.ts` — auto-fire next prompt on completion

### UAT

- Can queue multiple prompts before sending
- Queue indicator shows correct count
- "Run Queue" fires prompts in order, waiting for each to complete
- Can reorder, remove, and clear queued items
- Canceling mid-queue stops execution and preserves remaining items
- Queue state is visible and editable while running

---

## Phase 7: Search, Export, Notifications & Polish

**Complexity: M**

**Dependencies:** Phase 1, Phase 2, Phase 5 (for background notifications)

### Features

- **Full-text search**: Search bar in conversation sidebar, queries FTS5, results show conversation title + matching snippet + timestamp, click → load conversation + scroll to match
- **Conversation export**: "Export as Markdown" → clipboard or file (from sidebar right-click menu)
- **Background run notifications**: In-app toast ("Agent finished: [title]" + click-to-elevate), OS notification via Electron `Notification` API, configurable in Settings
- **Settings**: `chat.backgroundNotifications` (enum: inApp/os/both)
- **Command palette entries**: New conversation, Close conversation, Next/Previous conversation, Toggle sidebar, Toggle Fresh mode, Search conversations, Export conversation, Pin/Unpin, Run queue, Clear queue
- **Keyboard shortcuts**: Bindings for all above commands

### Key files likely touched

- `src/renderer/src/components/chat/ChatSidebar.vue` — search bar integration
- `src/main/services/ChatDatabase.ts` — FTS5 query methods
- `src/main/ipc/chatDbHandlers.ts` — search IPC handler
- `src/renderer/src/stores/chat.ts` — export logic
- `src/main/ipc/` — notification handlers (Electron Notification API)
- `src/renderer/src/composables/usePanelCommands.ts` — command palette entries
- `src/shared/settings/schema.ts` — `chat.backgroundNotifications` setting
- `src/renderer/src/views/Settings.vue` — notification preference UI

### UAT

- Search finds messages across all conversations for current project
- Search results show title, snippet, and timestamp
- Clicking a search result loads the conversation and scrolls to the match
- Export produces valid Markdown with conversation metadata
- Background run toast appears when demoted agent finishes
- OS notification fires when app is minimized (configurable)
- All command palette entries work
- Keyboard shortcuts are documented and functional

---

## Architecture Notes

### Database Location
Project-scoped: `<userData>/allurbase/chat/<projectPathHash>/chat.db`

### Schema (from spec)
```sql
conversations (id, projectPath, agentId, agentIcon, title, pinned, createdAt, updatedAt)
messages (id, conversationId, role, createdAt)
message_parts (id, messageId, type, content, metadata, sortOrder)
```

### Key Design Decisions (reference — see M3-SPEC.md for full details)
- Conversation list is a sidebar inside ChatPanel, not a separate panel
- Fresh mode toggle sits next to FAFO button
- Diff cards use Shiki for inline preview, Monaco for full diff view
- Binary choice detection is separate from MCQ extraction
- Elevation tier determines resume strategy (--resume vs XML injection)
- Prompt queue is editable and cancellable mid-execution
- FTS5 powers both search and future RAG features
- All features must ship with command palette entries and keyboard shortcuts
