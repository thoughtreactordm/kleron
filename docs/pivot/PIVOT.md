# AllUrBase Strategic Pivot — From Editor-Lite to Agentic Command Center

## Context

The agentic coding ecosystem is converging on chat-centric apps. AllUrBase's original thesis — an IDE-like shell with built-in code editing, review, and WYSIWYG builder — competes poorly against VS Code, Cursor, and dedicated editors. But its real strengths — multi-agent terminal orchestration, structured stream parsing, unified timeline, and chat-based agent direction — are genuinely differentiated. This pivot reshapes the app around those strengths.

**Core identity shift:** AllUrBase stops trying to be an editor and becomes an **agentic command center** — a panel-based workspace where chat drives agent orchestration, terminals show execution, timelines provide observability, and a built-in wiki/kanban powers spec-driven workflows.

---

## Current State Summary (~15,000+ lines audited)

### Keep & Evolve (Core Differentiators)

| Feature           | Lines  | Quality   | Pivot Role                                                        |
| ----------------- | ------ | --------- | ----------------------------------------------------------------- |
| Terminal system   | ~870   | Excellent | Agent execution layer — stays as dockable panel                   |
| Stream Parser     | ~595   | Excellent | Agentic backbone — unchanged                                      |
| Timeline          | ~960   | Excellent | Observability panel — evolves into interactive audit trail        |
| Chat              | ~920   | Good      | Becomes THE primary interface — always visible, context-aware     |
| Settings          | ~1,700 | Excellent | Extended for panel layouts, agent profiles, editor prefs          |
| Git integration   | ~870   | Good      | Becomes a dockable panel (currently VC view)                      |
| File Explorer     | ~890   | Good      | Stays as dockable panel, gains drag-to-chat for context injection |
| Project lifecycle | ~200   | Good      | Unchanged                                                         |
| Ollama            | ~280   | Good      | Stays, feeds into agent profiles                                  |

### Keep Infrastructure, Remove UX Layer

| Feature         | Lines  | What stays                                                    | What goes                       |
| --------------- | ------ | ------------------------------------------------------------- | ------------------------------- |
| Builder preview | ~1,400 | WebContentsView, PTY URL detection, session lifecycle         | Self-contained Build view route |
| CDP/Picker      | ~1,200 | CDP wrappers, picker controller, editable ancestor resolution | —                               |
| Insights        | ~1,050 | InsightsBridge, feed store, InsightsStrip UI                  | Locked-to-Build-view coupling   |

### Keep (revised — Monaco retained)

| Feature        | Lines | Pivot Role                                                                                                   |
| -------------- | ----- | ------------------------------------------------------------------------------------------------------------ |
| Monaco editor  | ~530  | Retained as **EditorPanel** — tabbed code editing inside a dockable panel with diff support, IntelliSense, and agent decorations |

> **Decision change (Apr 2026):** Monaco was originally slated for removal. After building the panel system, Monaco was adopted as the EditorPanel — a dockable, tabbed code editor with diff mode, TypeScript IntelliSense, and scaffolded agent decoration APIs. External editor integration remains as a complementary feature for users who prefer their own editor.

### Remove

| Feature                   | Lines | Reason                                                                                                           |
| ------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------- |
| Code view (as route)      | ~330  | Replaced by EditorPanel                                                                                          |
| Review view (as route)    | ~250  | Diffs shown in EditorPanel diff mode                                                                             |
| Spec view (as route)      | ~300  | Replaced by MarkdownPanel                                                                                        |
| Builder proposal pipeline | ~890  | liveEditEngine, applyStateMachine, blastRadiusClassifier, stashSnapshot, proposalStore — WYSIWYG model abandoned |
| Builder spike             | ~100  | Already marked for deletion                                                                                      |

**Net removal:** ~1,870 lines of application code (Monaco infrastructure retained for EditorPanel)

---

## Target Architecture

### Layout Model: Chat-Centric Dockable Panels

```
+-------------------------------------------------------------------+
|  [Logo]  File  View  Go             [Layout: Building v]    [+]   |
+----------+-----------------------------+-------------------------+
|          |                             |                         |
| Explorer |         CHAT (always)       |   Sidekick Panel(s)    |
|  Panel   |                             |   - Terminal            |
|          |  [pinned context cards]     |   - Preview             |
|          |                             |   - Timeline            |
|          |  agent conversation         |   - Insights            |
|          |  with orchestrator          |   - Git                 |
|          |                             |   - Wiki/Kanban         |
|          |  [/task  /spec  @agent]     |                         |
|          |                             |   (tabbed or split)     |
+----------+-----------------------------+-------------------------+
|                    Terminal Dock (optional bottom)                |
+-------------------------------------------------------------------+
```

**Key principles:**

- **Chat is omnipresent** — always visible in the center column
- **Panels dock left or right of chat** — draggable, tabbable, splittable
- **Explorer** stays as left-side panel (familiar, useful for project context)
- **Preset layouts** save/restore panel arrangements (e.g., "Planning", "Building", "Debugging", "Review")
- **Terminal** can dock bottom (current behavior) OR as a right-side panel
- Underlying system supports full drag-and-dock; presets give opinionated defaults

### Panel Inventory (each is a self-contained Vue component with standard interface)

| Panel             | Source                                                         | New/Existing |
| ----------------- | -------------------------------------------------------------- | ------------ |
| ChatPanel         | Promoted from Chat view                                        | Evolve       |
| TerminalPanel     | Existing TerminalPaneGroup                                     | Adapt        |
| TimelinePanel     | Existing Timeline component                                    | Adapt        |
| FileExplorerPanel | Existing FileExplorer — add multi-root + conversations section | Evolve       |
| PreviewPanel      | Slimmed Builder (WebContentsView + picker)                     | Rework       |
| InsightsPanel     | Extracted from Build view                                      | Extract      |
| GitPanel          | Existing VersionControl view                                   | Adapt        |
| EditorPanel       | Monaco in dockable panel with tabbed files + diff mode         | Evolve       |
| WikiPanel         | New — markdown wiki pages                                      | **New**      |
| KanbanPanel       | New — task cards with structured fields                        | **New**      |
| AgentProfilePanel | New — agent config per project                                 | **New**      |

---

## Feature Designs

### 1. Context Cards (Chat Context Injection)

Any panel can produce "context cards" — structured snippets pinned to the chat:

- **File Explorer:** Drag file/folder into chat → card with file path (and optional Shiki-highlighted preview)
- **Terminal:** Select output range → card with terminal output
- **Timeline:** Click event → card with agent action summary
- **Preview + Picker:** Select element → card with DOM snapshot, computed styles, a11y data
- **Insights:** Click insight → card with network/console/error detail
- **Git:** Stage selection → card with diff
- **Kanban:** Drag card → card with task spec + acceptance criteria

Cards are **pinned above the chat input** and included in the agent's context window. Can be dismissed, reordered, or elevated to kanban cards.

### 2. Wiki/Kanban (Notion-Lite, Git-Tracked)

**Wiki pages:** Obsidian-compatible markdown in `.allurbase/wiki/`. Uses `[[wikilinks]]` for internal links, YAML frontmatter for metadata. AllUrBase renders in WikiPanel; users with Obsidian can open the same folder as a vault for graph view, backlinks, and power editing. No API coupling — shared directory, file watchers handle sync.

Future phase: RAG indexing over wiki + specs + kanban + codebase using local embeddings (`@xenova/transformers`), giving the orchestrator agent ambient knowledge-base context beyond just pinned cards.

**Kanban cards:** Structured markdown files in `.allurbase/kanban/` with YAML frontmatter:

```yaml
---
title: Implement auth middleware
status: todo | in-progress | in-review | done
agent: claude | cursor | ollama
branch: feat/auth-middleware
acceptance:
  - JWT validation works
  - Rate limiting enforced
---
Card body / description in markdown...
```

**Pipeline flow:**

- Wiki spec → extract tasks → Kanban cards (manual or `/task create` in chat)
- `/task start [card]` in chat → sets status, creates branch, loads card as context, agent begins work
- `/task review` → agent runs signoff checks, sets status to in-review
- Cards can be dragged into chat as context cards
- Status updates reflected in real-time in KanbanPanel

**Key:** Everything is git-tracked markdown. No external service dependency. Portable, versioned, auditable.

### 3. Agent Profiles

Per-project config in `.allurbase/agents.json` (or project settings):

```json
{
  "profiles": {
    "architect": { "cli": "claude", "model": "opus", "systemPrompt": "..." },
    "implementer": { "cli": "cursor", "systemPrompt": "..." },
    "reviewer": { "cli": "claude", "model": "sonnet", "systemPrompt": "..." },
    "quick": { "cli": "ollama", "model": "qwen3:32b" }
  },
  "orchestrator": "architect",
  "costLimits": { "perTask": 5.0, "perDay": 50.0 }
}
```

Chat talks to the **orchestrator** agent. Orchestrator can delegate to other profiles via terminal spawning. Stream parser tracks costs across all agents.

### 4. Orchestrator Multi-Agent Model

- User talks to one agent in chat (the orchestrator)
- Orchestrator delegates to specialist agents in background terminals
- Each terminal tab shows an agent's execution
- Timeline interleaves all agents' events with color-coded agent labels (already supported!)
- User doesn't chat with specialists directly — chat stays clean
- Terminal panels show the raw work; timeline shows the structured summary

### 5. File Opening (External Editor Integration)

- **Default:** Files open in OS-registered application (`shell.openPath`)
- **Override:** `settings.editor.command` (e.g., `"code"`, `"cursor"`, `"subl"`) with line number support (`code -g file:line`)
- **Inline preview:** When hovering/clicking a file reference in chat or explorer, show a lightweight Shiki-highlighted read-only preview in a popover or panel. No editing — just quick context.
- **Drag-to-chat:** Dragging from explorer creates a context card, not an editor tab

### 6. Enhanced Explorer (Multi-Root + Conversations)

**Multi-root workspaces:**

- Explorer supports multiple project roots in collapsible sections (like VS Code multi-root workspaces)
- Each root has its own file tree with independent git status tracking
- `readDirectory`/`listAllFiles` IPC already takes a path arg — works per-root without backend changes
- Workspace config stored in `.allurbase/workspace.json` or project settings

**Lifecycle implications (critical):**
Today the entire app is single-project: `projectPath` in the app store drives git service init, file watchers, terminal CWD, stream parser context, timeline persistence, and settings scoping. Multi-root requires:

- **Active project concept:** One root is "active" at a time (clicked in explorer, or terminal focused in that root). Git status, file watchers, and branch display track the active root.
- **Per-root services:** Git service, file watchers, and fs change listeners need to be instantiated per root (currently singleton via `initGit(projectPath)`). This is the biggest backend change.
- **Terminal affinity:** Each terminal tab already tracks its CWD. Multi-root means terminals can belong to different roots — the terminal store needs a `rootPath` per tab, and spawning defaults to the active root.
- **Timeline scoping:** Timeline events already carry agent/terminal IDs. Add a `rootPath` field so events can be filtered per project or shown interleaved.
- **Stream parser:** Already per-agent, which maps to per-terminal. No fundamental change needed — just ensure cost tracking can aggregate per-root.
- **Settings:** Global settings stay global. Per-project settings (agent profiles, kanban) resolve from the active root's `.allurbase/` directory.
- **Workspace-level persistence:** The workspace itself (which roots are open, their order, active root) persists separately from any single project. Stored in app userData or a workspace file.

**Saved conversations:**

- New collapsible section in Explorer listing saved chat sessions
- Each entry shows: conversation title (or auto-generated summary), date, and a small **model icon** identifying which agent/model was used (Claude, Cursor, Ollama, etc.)
- Clicking a conversation loads it in the ChatPanel (chat store already supports session data — needs persistence + listing)
- Conversations stored as JSON in `.allurbase/conversations/` (git-trackable, portable)
- Filter/search within conversation list
- Drag a past conversation into chat as a context card (summary of what was discussed/decided)

---

## Implementation Milestones

### Milestone 1: "The Pivot" _(complete)_

The app sheds its editor-lite identity and becomes a panel-based agentic workspace. When this ships, it looks and feels like a different product.

**Panel System (includes tech spike):**

- Evaluate docking libraries (`vue-golden-layout`, `splitpanes`, custom) via spike
- Implement dockable panel layout engine
- Define panel component interface (`PanelDef`: id, title, icon, component, defaultSlot)
- Migrate existing features to panel components (terminal, timeline, explorer, git, chat)
- Layout presets (Planning, Building, Debugging) + persistence per project
- Remove router-based view navigation → panel arrangement

**Chat Promotion:**

- Chat becomes omnipresent center panel
- Always visible regardless of layout preset

**MarkdownPanel (Spec Editor Evolution):**

- Spec editor preserved and generalized into a MarkdownPanel
- WYSIWYG markdown editing (existing Nuxt UI Editor) for specs, wiki pages, any `.md` content
- Opens markdown files from explorer or wiki navigation
- Same component serves as wiki page editor in M3

**EditorPanel (Monaco retained):**

- Monaco adopted as a dockable panel with internal tab bar for multiple open files
- Transient (single-click) and pinned (double-click/edit) tabs
- Diff sub-mode for side-by-side comparisons
- TypeScript IntelliSense via language service
- Editor enhancements: sticky scroll, bracket colorization, linked editing
- Agent decoration scaffolds: inline decorations, Code Lens, ghost text, drop provider

**Removals:**

- Code view + CodeTab (replaced by EditorPanel)
- Review view + ReviewTab (replaced by EditorPanel diff mode)
- Builder WYSIWYG pipeline (liveEditEngine, applyStateMachine, blastRadiusClassifier, stashSnapshot, proposalStore)
- Builder spike (`src/main/spike/`)
- Orphaned stores, composables, types, settings keys

**External Editor Integration:**

- System default via `shell.openPath`, configurable override via `settings.editor.command`
- Line number support where possible (`code -g file:line`)
- Shiki-based inline code/diff preview in chat and explorer hovers
- Complementary to EditorPanel — users can choose in-app or external editing

### Milestone 2: "Context-Aware" _(complete)_

The app becomes smart about context flow between panels.

- Context card system (data model, pinning UI above chat input, serialization for agent context)
- Drag-to-chat from explorer (files/folders), terminal (output selection), timeline (events)
- Extract PreviewPanel from Build view (WebContentsView + picker as context scoping tool for chat)
- Extract InsightsPanel (decouple from Build view)
- Picker selections → context cards (DOM snapshot + styles + a11y)
- Context cards can be dismissed, reordered, or elevated to kanban cards (M3)

### Milestone 2.5: "QoL Polish" _(complete)_

A focused quality-of-life pass that brings the command palette, keyboard shortcuts, and settings UI up to parity with the new panel-based UX established in M1 and the context card system added in M2. No new features — this milestone refines the existing surface area so it feels cohesive before M3 adds wiki/kanban.

**Depends on:** M2 (context cards and all panel extractions complete)

**WS-A — Command Palette:**

- Audit existing command registry — remove commands for deleted features (code view, review view, build mode, Monaco)
- Add commands for panel system (toggle/focus each panel, switch preset)
- Add commands for context cards (clear all, pin selection, toggle preview)
- Add commands for preview panel (start/stop, config switch, picker, URL navigation)
- Add commands for external editor and markdown panel
- Review command categories and grouping for new UX

**WS-B — Keyboard Shortcuts:**

- Remove shortcuts for deleted features
- Add panel toggle shortcuts, preset switching shortcuts (Cmd+1/2/3/4)
- Add context card and preview shortcuts
- Establish modifier key conventions (Cmd+Shift for panels, Cmd+Alt for presets)
- Update shortcuts panel in Settings.vue; verify command palette shows bindings

**WS-C — Settings Cleanup & Expansion:**

- Audit `schema.ts` vs `Settings.vue` — find orphaned keys and missing UI
- Remove dead settings (Monaco, code view, review view, build mode)
- Verify all M1/M2 settings are wired in UI
- Add new settings (per-panel defaults, context card behavior, preview auto-start)
- Reorganize Settings.vue sections: General, Appearance, Layout & Panels, Editor, Terminal, Preview, Context Cards, Keyboard Shortcuts

#### Cross-Cutting Policy (Standing Requirement for M3+)

M2.5 sets the baseline. From M3 onward, every milestone must:

1. **Command palette** — Ship command palette entries for all new user-facing actions
2. **Keyboard shortcuts** — Ship default bindings for frequent actions; less frequent actions must be bindable
3. **Settings** — Add configurable behavior to `schema.ts` AND `Settings.vue` in the same card
4. **Removal hygiene** — If removing/replacing a feature, remove associated commands, shortcuts, and settings keys

### Milestone 3: "Upgraded Chat" _(active — scoping)_

The chat panel transforms from a volatile single-session interface into a persistent, multi-conversation command surface with bidirectional flow to the Timeline workstream layer. See `docs/m3/M3-SPEC.md` for the full specification.

- **SQLite persistence** (`better-sqlite3`) — conversations survive restarts, full-text search via FTS5
- **Multi-chat** — multiple simultaneous conversations (tabbed in ChatPanel), "Fresh" mode toggle for always-new-session
- **Conversation sidebar** — flat list in ChatPanel, pinned on top, agent icons, LLM-generated titles (user-editable), retention cap (10, configurable), hard prune
- **Diff cards** — git-based inline diff previews in chat (Shiki, ~12 lines, expand for full, "Open in Editor" escalation)
- **Message actions** — copy + retry on each message
- **Elevation (Timeline → Chat)** — promote headless workstreams into interactive conversations via worktree menu in Timeline; Tier 1 (Claude/Codex/Gemini: `--resume`), Tier 2 (others: history injection)
- **Demotion (Chat → Timeline)** — "Run in Background" toggle on send; headless agent run visible in Timeline, OS/in-app notifications on completion
- **Context card improvements** — wire `autoDismissOnSend`, quick actions (Explain/Test/Refactor/Review), image/screenshot paste as context card
- **Prompt chaining** — queue icon on send, sequential execution, editable queue
- **Response parsing** — binary choice detection (conservative, separate from MCQ), skill suggestion buttons above input (validated against skill registry, persist until next send)
- **Streaming progress** — structured progress from tool-use events ("Editing 3 files (2/3)")
- **Conversation export** — "Export as Markdown" to clipboard or file
- **Agent switch warning** — warns when switching agents breaks session resume chain
- **Command palette + shortcuts** — per M2.5 standing policy

### Milestone 4: "Self-Contained"

The app gains its own project management system and stops depending on external tools for spec/task workflows.

- **WikiPanel:** MarkdownPanel pointed at `.allurbase/wiki/` with `[[wikilinks]]` navigation, Obsidian-compatible format, YAML frontmatter
- **KanbanPanel:** Structured markdown cards in `.allurbase/kanban/`, board UI, status workflow (todo → in-progress → in-review → done), acceptance criteria fields
- `/task` chat commands for card lifecycle (create, start, review, done)
- Git-tracked storage — portable, versioned, auditable

### Milestone 5: "Universal Agent"

The app becomes model-agnostic and handles its own orchestration.

- Agent profiles (per-project configs: model, CLI, system prompt, cost limits)
- Orchestrator model (single chat → delegates to specialists in background terminals)
- Multi-root workspace support (per-root git/file services, active project concept, terminal affinity)
- Enhanced Explorer with multi-root project trees
- Tool harness for local models (see below)

### Milestone 5 — Local Model Tool Harness (Universal Agent Runtime)

AllUrBase currently treats Ollama as a utility-only API (tab naming, insights, commit drafts). CLI agents (Claude Code, Cursor) bring their own tool harness. This phase builds AllUrBase's own lightweight tool execution runtime so **any model with function-calling support** becomes a full coding agent — no external CLI required.

**Why this matters:** Claude Code and Cursor are locked to their respective models. AllUrBase's harness would let users run Qwen, Llama, DeepSeek, Mistral, or any future model as a first-class coding agent with the same capabilities. This is the "multi-model, open-source" differentiator.

#### Tool Registry

Define a core set of tools AllUrBase provides to models:

| Tool             | Description                                       | Safety                                       |
| ---------------- | ------------------------------------------------- | -------------------------------------------- |
| `bash`           | Execute shell commands in project terminal        | Confirm destructive ops (rm, git push, etc.) |
| `read_file`      | Read file contents (with line range)              | Auto-approve (read-only)                     |
| `write_file`     | Create or overwrite a file                        | Show diff, require approval                  |
| `edit_file`      | Search-and-replace edit (like Claude Code's Edit) | Show diff, require approval                  |
| `glob`           | Find files by pattern                             | Auto-approve                                 |
| `grep`           | Search file contents by regex                     | Auto-approve                                 |
| `list_directory` | List directory contents                           | Auto-approve                                 |

Tools are defined as JSON Schema (OpenAI function-calling format, which Ollama also supports). The registry lives in `src/shared/tools/` so both main process and renderer can reference tool definitions.

#### Agentic Loop Engine

New service: `src/main/services/AgentLoopService.ts`

```
User message
    ↓
Send to model (with tools array + conversation history)
    ↓
Model responds with tool_calls[] or text
    ↓
If tool_calls:
    For each tool call:
        → Classify safety (auto-approve vs. confirm)
        → If confirm needed: push to renderer for user approval
        → Execute tool
        → Collect result
    Send tool results back to model
    ↓ (loop)
If text (no tool calls):
    Display final response
    ↓ (done)
```

This is the same loop Claude Code, Codex, and every agent SDK implements. The difference: AllUrBase's loop runs against _any_ model endpoint.

#### Safety & Confirmation Layer

- **Auto-approve:** read_file, glob, grep, list_directory (read-only operations)
- **Show-and-confirm:** write_file, edit_file (show diff in chat, user clicks approve/reject)
- **Confirm with warning:** bash (show command, flag destructive patterns like `rm -rf`, `git push --force`)
- **Configurable per-profile:** Agent profiles can set `autoApprove: ["read_file", "glob", "grep", "bash"]` for trusted agents
- **Rate limiting:** Max tool calls per turn (configurable, default 25) to prevent runaway loops

#### Model Compatibility Layer

Different providers format tool calls differently:

- **Ollama:** Uses OpenAI-compatible `tools` parameter in `/api/chat`. Returns `message.tool_calls[]` with function name + arguments
- **OpenAI-compatible APIs** (vLLM, LM Studio, text-generation-webui): Same format
- **Anthropic API direct:** Claude's native tool_use format (different from OpenAI). Support this for users who want to use Claude via API key rather than CLI

The compatibility layer normalizes tool call/result formats so the agentic loop is provider-agnostic. Config:

```json
{
  "providers": {
    "ollama": { "type": "ollama", "baseUrl": "http://localhost:11434" },
    "lmstudio": { "type": "openai-compat", "baseUrl": "http://localhost:1234/v1" },
    "anthropic": { "type": "anthropic", "apiKey": "..." },
    "openai": { "type": "openai", "apiKey": "..." }
  }
}
```

#### Integration with Existing Infrastructure

- **Terminal system:** `bash` tool executes via the existing PTY/child_process spawn infrastructure. Output captured and returned as tool result.
- **File I/O:** `read_file`, `write_file`, `edit_file` use existing `fs:*` IPC handlers
- **Chat store:** New message part types aren't needed — `tool-use` and `tool-result` parts already exist in `ChatMessagePart`. The agentic loop just needs to emit the same events the stream parser does for CLI agents.
- **Timeline:** Tool executions emit the same `agent:tool-use`, `agent:tool-result`, `agent:file-edit`, `agent:shell-cmd` stream events. Timeline doesn't need to know whether the agent is a CLI or an API model.
- **Stream parser coexistence:** CLI agents (Claude Code, Cursor) continue using the existing stream-json parser. API-based agents use the new agentic loop. Both emit the same event types. The chat store is agnostic.

#### Stretch: MCP Server Support

AllUrBase could also act as an MCP client — connecting to external MCP servers and exposing their tools to any model. This would let local models use tools like web search, database access, or any MCP-compatible service. Deferred but architecturally enabled by the tool registry design.

### Milestone 6: "Intelligence" (future)

- Index wiki pages, specs, kanban cards, and source files into local vector store
- Local embeddings via `@xenova/transformers` (no external API dependency)
- Orchestrator agent gets ambient context retrieval alongside pinned context cards
- Incremental indexing on file change (wiki watcher already in place)
- Query interface in chat: agent can search knowledge base during reasoning
- Timeline replay (click past agent runs to inspect, optionally re-run with different instructions)
- MCP client support for local models (expose external MCP server tools to any model)

---

## Verification

Since this is a strategic planning document (not implementation), verification means:

1. The audit accurately reflects the codebase (confirmed via 3-agent parallel exploration)
2. The decisions align with user's stated goals (confirmed via 2 rounds of multiple-choice Q&A)
3. The removal list is complete and accurate (cross-referenced with agent findings)
4. The panel architecture preserves all "keep" infrastructure while enabling the new UX model
