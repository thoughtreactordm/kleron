# Milestone 3: "Upgraded Chat" — Specification

M3 transforms the chat panel from a volatile, single-session interface into a persistent, multi-conversation command surface with bidirectional flow to the Timeline workstream layer.

**Milestone theme:** The chat becomes an experience worth returning to.

---

## Storage & Persistence

### SQLite Database (`better-sqlite3`)

- Single database per project: `<userData>/allurbase/chat/<projectPathHash>/chat.db`
- Tables: `conversations`, `messages`, `message_parts`
- Full-text search via FTS5 virtual table on message content, indexed on insert
- Retention: 10 most recent conversations kept (configurable in Settings), hard prune — no grace period
- Pinned conversations are immune from pruning
- Conversation export: "Export as Markdown" → clipboard or file

### Conversation Model

```ts
interface Conversation {
  id: string               // UUID
  title: string            // LLM-generated, user-editable
  pinned: boolean
  agentIcon: string        // Agent brand icon, or generic "multi" icon for mixed-agent chats
  createdAt: number
  updatedAt: number
  sessionIds: Record<string, string>  // agentBrand → resumeSessionId (for Tier 1 agents)
}
```

---

## Sidebar

- Flat list inside the ChatPanel (not a separate panel)
- Pinned conversations stuck at top, most recent below
- Each entry shows: title, agent icon/tag, timestamp
- Click to load conversation into the chat area
- Right-click: Rename, Pin/Unpin, Export, Delete

---

## Multi-Chat

- Multiple simultaneous conversations, tab-style within ChatPanel
- Each tab is an independent conversation with its own agent context and history
- Multi-agent behavior preserved: users can switch agents mid-conversation (same as today)
- Agent icon shifts to a generic "multi" icon when multiple agents are used in one conversation

### Agent Switch Warning

When switching agents in a conversation that has an active resume session chain (Tier 1), display a warning:
> "Switching agents will break the session resume chain with [Agent]. The new agent will start a fresh session with conversation history injected as context."

User confirms or cancels.

### "Fresh" Mode

- Toggle next to the FAFO button
- When active: every send starts a new conversation, switches to it immediately (old one persists in sidebar)
- When inactive: sends append to the current conversation (default behavior)

---

## Conversation Titling

- LLM-generated title after the first agent response (via Ollama, matching current terminal tab naming flow but with improved prompt)
- User can override by clicking the title in the sidebar or tab header → inline edit
- Title stored in `conversations` table, updated on rename

---

## Diff Cards

Inline diff previews surfaced in chat after agent turns.

### Data Source

Git-based, agent-agnostic: after each agent turn completes, run `git diff` against the pre-turn state. No per-agent parsers needed.

### Rendering

- New `ChatDiffCard.vue` component
- First ~12 lines rendered via `CodePreview` (Shiki) with `diff` language highlighting
- Expand toggle reveals the full diff content
- "Open in Editor" button → pipes to `useEditorPanel.openDiff()` for full Monaco side-by-side
- Add `diff` to the Shiki language loader (one line)

---

## Message Actions

### Copy

- Copy button on each message (entire message text)
- Copy button on individual code blocks within messages

### Retry

- Retry button on the last assistant message
- Re-sends the preceding user message to get a different response
- Previous response is replaced (not branched)

---

## Timeline ↔ Chat Bidirectional Flow

### Elevation: Timeline → Chat

Promote a headless agent workstream from Timeline into an interactive chat conversation.

**Trigger:** Action in the worktree dropdown menu at the top of the TimelinePanel.

**Tier 1 — Agents with session resume (Claude Code, Codex, Gemini CLI):**
- Headless process completes its current turn (or is interrupted)
- New conversation created, back-populated with run history mapped from timeline events
- Next user message fires `--resume <sessionId>` — true continuation with full server-side state

**Tier 2 — Agents without resume (Cursor, Pi/Ollama):**
- Same UX, but agent starts a fresh session with full conversation history injected as XML context
- Functionally close — agent has all the context but doesn't "remember"

**Timeline → Chat message mapping:** `TimelineEvent[]` → `ChatMessage[]` mapper leveraging overlapping schemas (both use thinking, tool-use, tool-result, text part types).

### Demotion: Chat → Timeline ("Run in Background")

- Toggle on the send button: "Run in Background"
- Sends the prompt but routes it to a headless agent run visible in Timeline instead of streaming in chat
- Creates a timeline session with the prompt as context

### Background Run Notifications

When a demoted/background agent run finishes:
- **(A)** In-app toast: "Agent finished: [title]" with click-to-elevate action
- **(B)** OS-level notification via Electron `Notification` API (works when minimized)
- **(C)** Configurable in Settings: in-app only, OS only, or both (default: both)

---

## Context Card Improvements

### Auto-Dismiss on Send

- Wire up the existing `autoDismissOnSend` setting (exists in schema, not implemented)
- Add a quick toggle directly in the context card strip UI for inline control

### Quick Actions

When a context card is present (file, code selection, etc.), offer one-click action buttons:
- **Explain** — sends card + "Explain this code" prompt
- **Test** — sends card + "Write tests for this" prompt
- **Refactor** — sends card + "Refactor this code" prompt
- **Review** — sends card + "Review this code" prompt

### Image/Screenshot Paste

- Paste an image directly into the chat input area
- Creates a context card with the image preview
- Included in agent context for multimodal models (Claude, Gemini)
- Non-multimodal agents receive a text note that an image was provided but cannot process it

---

## Prompt Chaining

Sequential prompt queue for multi-step workflows.

### UX

- Queue icon on the send button (next to send/background toggle)
- Click queue icon → adds current input text to the queue instead of sending
- Queue indicator shows count of queued prompts
- "Run Queue" action to fire prompts sequentially — agent finishes prompt N, auto-fires prompt N+1
- Queue is editable: reorder, remove individual items, clear all
- Canceling mid-queue stops execution and preserves remaining queued items

---

## Response Parsing Enhancements

### Binary Choice Detection

- New `extractBinaryChoice(text)` parser — separate from `extractMCQ`, no cross-contamination
- Conservative patterns only: `(yes/no)`, `Should I...`, `Do you want me to...`, `Would you like me to...`
- Renders as compact button pair in the message area (same visual region as MCQ, not inline with text)
- Clicking a choice auto-fills and sends the response

### Skill Suggestion Parsing

- New `extractSkillSuggestions(text)` parser
- Scans completed agent messages for `/<skill-name>` or `/<skill>:<subskill>` patterns
- Validates against the registered skill list (no false positives from code examples)
- Renders as action buttons in a bar **above the prompt input**
- Persists until the user sends their next message, then clears
- Running one skill does not clear the remaining suggestions

---

## Streaming UX

### Progress Estimation

- During agent streaming, show structured progress from tool-use events
- "Editing 3 files... (2/3 done)" based on file-edit tool events
- "Running command..." based on shell-cmd events
- Lightweight — decorates the existing `GeneratingIndicator`, does not replace it

---

## Full-Text Search

- FTS5 virtual table indexed on insert
- Search bar in the conversation sidebar
- Searches across all persisted conversations for the current project
- Results show: conversation title, matching message snippet, timestamp
- Click result → loads conversation and scrolls to matching message

---

## Settings (new keys required)

All new settings added to `schema.ts` AND wired in `Settings.vue`:

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `chat.maxConversations` | number | 10 | Max conversations retained before pruning |
| `chat.freshMode` | boolean | false | Always start new conversation on send |
| `chat.backgroundNotifications` | enum | "both" | Background run notification preference: "inApp", "os", "both" |
| `chat.autoDismissContextCards` | boolean | false | Clear context cards after sending (wire existing setting) |

---

## Command Palette & Shortcuts (standing M2.5 policy)

New commands and bindings shipped with this milestone:

- New conversation / Close conversation / Next conversation / Previous conversation
- Toggle sidebar / Toggle Fresh mode
- Search conversations
- Export conversation
- Pin/Unpin conversation
- Run queue / Clear queue

---

## Agent Resume Support Reference

| Agent | Resume Command | Elevation Tier |
|-------|---------------|----------------|
| Claude Code | `--resume <id>` | Tier 1 — true continuation |
| Codex (OpenAI) | `resume <id>` (positional) | Tier 1 — true continuation |
| Gemini CLI | `--resume <id>` | Tier 1 — true continuation |
| Cursor | N/A | Tier 2 — history injection |
| Pi (Ollama) | N/A | Tier 2 — history injection |
