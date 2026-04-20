# Requirements: AllUrBase

**Defined:** 2026-03-19
**Core Value:** The full loop closes in-app: write a spec, fan it out to parallel agents in isolated worktrees, watch them work via the timeline, review the output, and merge — without touching a terminal.

---

## Phase 2.9 Requirements (active — completing now)

Finishing QoL Polish Pass #2 before Phase 3 begins.

### Command Palette (WS-A)

- [x] **CMND-01**: Command registry infrastructure and `useCommandRegistry` composable _(Done — T29-1)_
- [x] **CMND-02**: `CommandPalette.vue` — modal overlay with file search (Ctrl+P) and command search (Ctrl+Shift+P) modes, `>` prefix switching, registered in `App.vue`

### Terminal Polish (WS-B)

- [x] **TERM-01**: xterm padding configurable via `terminal.padding` setting; fit-on-show fix so terminals fill panel height on open and tab switch

### Terminal Splits (WS-C)

- [x] **TERM-02**: Terminal store refactored to pane-aware model (`TerminalPane[]`), supporting 1–3 independent panes each with their own tab list
- [x] **TERM-03**: `TerminalPaneGroup.vue` component and split panel UI — horizontal flex layout, split (+) / close (×) pane controls

### Insights Mode (WS-D)

- [x] **INSG-01**: Insights store (`InsightView` type, persisted via `store:get/set`) and `InsightsPopover.vue` wired into `FileExplorer.vue`
- [x] **INSG-02**: Ollama structured output call for Insights — parses `{ name, showOnly, highlight }` JSON response and applies file tree filter; saved view management

### Ollama Integration (WS-E)

- [x] **OLLA-01**: `OllamaService.ts` in main process — `generate`, `chat`, `listModels`, streaming; IPC channels registered; preload bridge entries added
- [x] **OLLA-02**: `ollama.*` settings keys in schema, AI / Local Models settings panel section, `useOllama` composable in renderer

### Terminal Tab Naming (WS-F)

- [x] **TERM-04**: Heuristic terminal tab naming from PTY output patterns; Ollama fallback naming after 15s; double-click inline rename UI

### Commit Draft (WS-G)

- [x] **CMMT-01**: "Draft with Ollama" button in Version Control panel — fetches staged diff, generates conventional commit message via Ollama, populates commit textarea

---

## Phase 3 Requirements (upcoming)

Transforming AllUrBase from a capable launcher into an active orchestrator.

### Timeline (WS-A)

- [x] **TMLN-01**: App parses structured output from agent streams (tool calls, file edits, shell commands, thinking blocks) into discrete timeline events
- [x] **TMLN-02**: Timeline panel displays events from all running agents in a unified chronological stream
- [x] **TMLN-03**: Timeline distinguishes event types visually (agent activity, git events, orchestrator decisions, cost/token usage)
- [x] **TMLN-04**: Timeline persists session history so past runs can be reviewed after agents complete

### Worktrees (WS-B)

- [x] **WTREE-01**: App creates an isolated git worktree per agent run from the main process
- [x] **WTREE-02**: User can see active worktrees and their associated agent in the UI
- [x] **WTREE-03**: User can initiate a merge or diff review from a completed worktree
- [x] **WTREE-04**: App cleans up worktrees after user merges or explicitly discards

### Orchestration Protocol (WS-C)

- [ ] **ORCH-01**: Orchestrating agent receives a spec and decomposes it into discrete sub-tasks with assigned worktrees
- [ ] **ORCH-02**: Orchestrating agent dispatches sub-agents and tracks their completion status
- [ ] **ORCH-03**: Sub-agents can hand off state and results back to the orchestrating agent via the App MCP Server
- [ ] **ORCH-04**: Orchestrator decisions and handoff events surface in the timeline

### Agent Registry (WS-D)

- [ ] **AGNT-01**: App maintains a live registry of running agents with status, worktree assignment, and output stream reference
- [ ] **AGNT-02**: User can view all active and recently completed agents from the UI
- [ ] **AGNT-03**: User can terminate a running agent
- [ ] **AGNT-04**: Agent spawn logic supports parallel launch of multiple CLI instances to separate worktrees

### App MCP Server (WS-E)

- [ ] **MCP-01**: App exposes an MCP server that running agents can connect to
- [ ] **MCP-02**: MCP server accepts handoff calls from sub-agents (state, result, status)
- [ ] **MCP-03**: MCP server routes incoming events to the timeline store and orchestrating agent
- [ ] **MCP-04**: MCP server exposes project state queries (current files, git status, agent registry) for agent context

### SDK / Chat Orchestrator (WS-F)

- [ ] **CHAT-01**: Chat view can dispatch a task to the agent infrastructure (same path as spec kick-off)
- [ ] **CHAT-02**: Chat-driven dispatch supports conversational iteration — follow-up messages refine or redirect running agents
- [ ] **CHAT-03**: Claude SDK integration provides an optional programmatic orchestration path alongside CLI dispatch

### Cost & Guardrails (WS-G)

- [ ] **COST-01**: Token usage tracked per agent run and displayed in the timeline
- [ ] **COST-02**: Cumulative session cost visible in the UI
- [ ] **COST-03**: User can configure a soft token/cost limit that triggers a warning or pause

---

## Out of Scope

| Feature                            | Reason                                                               |
| ---------------------------------- | -------------------------------------------------------------------- |
| Light mode                         | Dark mode only — explicit decision                                   |
| Docker / separate server processes | Everything runs inside Electron shell                                |
| Replacing Claude Code CLI          | SDK orchestration is additive; CLI execution is foundational         |
| Mobile / web                       | Electron desktop only                                                |
| Auto-merge across worktrees        | Human review at merge boundary preserved                             |
| Cloud LLM via Ollama integration   | Ollama only in Phase 2.9; cloud LLMs handled via existing CLI agents |

---

## Traceability

| Requirement | Roadmap Phase | Phase Name                              | Status   |
| ----------- | ------------- | --------------------------------------- | -------- |
| CMND-01     | —             | (pre-roadmap)                           | Complete |
| CMND-02     | Phase 1       | Complete Phase 2.9                      | Pending  |
| TERM-01     | Phase 1       | Complete Phase 2.9                      | Pending  |
| TERM-02     | Phase 1       | Complete Phase 2.9                      | Pending  |
| TERM-03     | Phase 1       | Complete Phase 2.9                      | Pending  |
| INSG-01     | Phase 1       | Complete Phase 2.9                      | Pending  |
| INSG-02     | Phase 1       | Complete Phase 2.9                      | Pending  |
| OLLA-01     | Phase 1       | Complete Phase 2.9                      | Pending  |
| OLLA-02     | Phase 1       | Complete Phase 2.9                      | Pending  |
| TERM-04     | Phase 1       | Complete Phase 2.9                      | Pending  |
| CMMT-01     | Phase 1       | Complete Phase 2.9                      | Pending  |
| TMLN-01     | Phase 2       | Stream Parser & Worktree Foundation     | Pending  |
| TMLN-02     | Phase 2       | Stream Parser & Worktree Foundation     | Pending  |
| TMLN-03     | Phase 2       | Stream Parser & Worktree Foundation     | Pending  |
| TMLN-04     | Phase 2       | Stream Parser & Worktree Foundation     | Pending  |
| WTREE-01    | Phase 2       | Stream Parser & Worktree Foundation     | Pending  |
| WTREE-02    | Phase 2       | Stream Parser & Worktree Foundation     | Pending  |
| WTREE-03    | Phase 2       | Stream Parser & Worktree Foundation     | Pending  |
| WTREE-04    | Phase 2       | Stream Parser & Worktree Foundation     | Pending  |
| AGNT-01     | Phase 3       | Agent Registry & Orchestration Protocol | Pending  |
| AGNT-02     | Phase 3       | Agent Registry & Orchestration Protocol | Pending  |
| AGNT-03     | Phase 3       | Agent Registry & Orchestration Protocol | Pending  |
| AGNT-04     | Phase 3       | Agent Registry & Orchestration Protocol | Pending  |
| ORCH-01     | Phase 3       | Agent Registry & Orchestration Protocol | Pending  |
| ORCH-02     | Phase 3       | Agent Registry & Orchestration Protocol | Pending  |
| ORCH-03     | Phase 3       | Agent Registry & Orchestration Protocol | Pending  |
| ORCH-04     | Phase 3       | Agent Registry & Orchestration Protocol | Pending  |
| MCP-01      | Phase 4       | App MCP Server                          | Pending  |
| MCP-02      | Phase 4       | App MCP Server                          | Pending  |
| MCP-03      | Phase 4       | App MCP Server                          | Pending  |
| MCP-04      | Phase 4       | App MCP Server                          | Pending  |
| CHAT-01     | Phase 5       | SDK Orchestrator & Chat Dispatch        | Pending  |
| CHAT-02     | Phase 5       | SDK Orchestrator & Chat Dispatch        | Pending  |
| CHAT-03     | Phase 5       | SDK Orchestrator & Chat Dispatch        | Pending  |
| COST-01     | Phase 6       | Cost Tracking & Guardrails              | Pending  |
| COST-02     | Phase 6       | Cost Tracking & Guardrails              | Pending  |
| COST-03     | Phase 6       | Cost Tracking & Guardrails              | Pending  |

**Coverage:**

- Phase 1 (Complete Phase 2.9): 10 pending + 1 pre-complete = 11 requirements
- Phase 2 (Stream Parser & Worktrees): 8 requirements
- Phase 3 (Agent Registry & Orchestration Protocol): 8 requirements
- Phase 4 (App MCP Server): 4 requirements
- Phase 5 (SDK Orchestrator & Chat Dispatch): 3 requirements
- Phase 6 (Cost Tracking & Guardrails): 3 requirements
- **Total mapped:** 32 requirements (1 complete, 31 pending)

---

_Requirements defined: 2026-03-19_
_Last updated: 2026-03-19 after initialization_
