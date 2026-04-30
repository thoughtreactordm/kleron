# Roadmap: AllUrBase (Pre-Pivot — Historical)

> **Note (Apr 2026):** This roadmap covers the pre-pivot phase structure (Phases 1-6) focused on stream parsing, worktree foundation, and agent orchestration. The project pivoted to a panel-based agentic command center in Apr 2026 with a new milestone roadmap (M1-M5). See `docs/pivot/PIVOT.md` for the canonical post-pivot roadmap. Phases 1-2 below are complete; Phases 3-6 were superseded by pivot milestones M1-M5.

**Phases:** 6 | **Requirements:** 32 | **Generated:** 2026-03-19

---

## Phase 1: Complete Phase 2.9

**Goal:** Ship all remaining QoL Polish Pass #2 work so Phase 2.9 is fully closed before Phase 3 begins.
**Requirements:** CMND-02, TERM-01, TERM-02, TERM-03, INSG-01, INSG-02, OLLA-01, OLLA-02, TERM-04, CMMT-01
**Plans:** 9/9 plans complete

Plans:

- [ ] 01-01-PLAN.md — Ollama settings panel (AI/Local Models section)
- [ ] 01-02-PLAN.md — Command palette: file search mode (Ctrl+P)
- [ ] 01-03-PLAN.md — Terminal split panes (up to 3, per-pane close)
- [ ] 01-04-PLAN.md — Terminal padding setting + fit-on-show fix
- [ ] 01-05-PLAN.md — Insights Mode store + InsightsPopover (query + filter)
- [ ] 01-06-PLAN.md — Draft commit with Ollama (Version Control panel)
- [ ] 01-07-PLAN.md — Gap fix: command palette command mode (ignoreFilter)
- [ ] 01-08-PLAN.md — Gap fix: terminal tab naming (\r collapse + no duplicate label)
- [ ] 01-09-PLAN.md — Gap fix: Insights save views (no auto-close, reliable save gate)

### Success Criteria

1. User can open the command palette with Ctrl+P (file search) and Ctrl+Shift+P (command search), including `>` prefix switching.
2. User can split the terminal panel into up to 3 independent panes and close any pane individually.
3. User can configure terminal padding and terminals fill the panel height on open and tab switch without manual resize.
4. User can activate Insights Mode from the file explorer — selecting a view filters and highlights the file tree.
5. User can click "Draft with Ollama" in the Version Control panel and receive a conventional commit message populated from the staged diff.

---

## Phase 2: Stream Parser & Worktree Foundation (WS-A + WS-B)

**Goal:** Build the two infrastructure layers with no dependencies — structured output parsing into timeline events and isolated worktree management — so all downstream Phase 3 workstreams have a foundation to build on.
**Requirements:** TMLN-01, TMLN-02, TMLN-03, TMLN-04, WTREE-01, WTREE-02, WTREE-03, WTREE-04
**Plans:** 8/8 plans complete

Plans:

- [x] 02-01-PLAN.md — Timeline types + stream parser extension (thinking/file-edit/shell-cmd routing)
- [x] 02-02-PLAN.md — WorktreeService + IPC handlers + preload bridge
- [x] 02-03-PLAN.md — Timeline persistence + worktrees store
- [x] 02-04-PLAN.md — Timeline UI: new event rendering + Active Worktrees section
- [x] 02-05-PLAN.md — Kickoff integration + merge/discard flow + ReviewView worktree diffs
- [x] 02-06-PLAN.md — Gap fix: stream parsing, CTA button styling, collapsible worktree section
- [x] 02-07-PLAN.md — Gap fix: worktree diff review and merge for uncommitted changes
- [x] 02-08-PLAN.md — Gap fix: timeline persistence across app restart

### Success Criteria

1. Agent output streams are parsed in real-time and discrete timeline events (tool calls, file edits, shell commands, thinking blocks) appear in the timeline panel as an agent runs.
2. The timeline distinguishes event types visually — agent activity, git events, and cost/token entries render with distinct visual treatments.
3. Timeline session history persists so the user can scroll back through completed agent runs after the session.
4. The app creates a new git worktree for each agent run; the user can see active worktrees and their associated agents in the UI.
5. From a completed worktree the user can initiate a diff review or merge; after merging or discarding, the worktree is cleaned up automatically.

---

## Phase 3: Agent Registry & Orchestration Protocol (WS-D + WS-C)

**Goal:** Add a live agent registry with parallel spawn support and define the orchestration protocol so a coordinating agent can decompose specs, dispatch sub-agents, and track their progress.
**Requirements:** AGNT-01, AGNT-02, AGNT-03, AGNT-04, ORCH-01, ORCH-02, ORCH-03, ORCH-04

### Success Criteria

1. The UI shows a live list of all running and recently completed agents, each with status and worktree assignment.
2. User can terminate any running agent from the UI without touching a terminal.
3. Multiple Claude Code CLI instances can be spawned in parallel to separate worktrees from a single spec kick-off.
4. An orchestrating agent decomposes a spec into sub-tasks, dispatches sub-agents, and tracks their completion — all visible as orchestrator decisions in the timeline.
5. Sub-agents can hand off results back to the orchestrating agent and those handoff events appear in the timeline.

---

## Phase 4: App MCP Server (WS-E)

**Goal:** Expose an in-process MCP server so running agents have a structured channel to hand off state, query project context, and route events back to the timeline and orchestrator.
**Requirements:** MCP-01, MCP-02, MCP-03, MCP-04

### Success Criteria

1. Running agents can connect to the app's MCP server without any external process or Docker dependency.
2. A sub-agent can call a handoff tool on the MCP server and the result appears in the timeline store and is routed to the orchestrating agent.
3. Agents can query the MCP server for current project state (file list, git status, agent registry) and receive accurate data.

---

## Phase 5: SDK Orchestrator & Chat Dispatch (WS-F)

**Goal:** Elevate the chat view into a conversational orchestration entry point and wire in the Claude SDK as an optional programmatic orchestration layer alongside CLI dispatch.
**Requirements:** CHAT-01, CHAT-02, CHAT-03

### Success Criteria

1. From the chat view the user can dispatch a task to the agent infrastructure — the same worktree and registry paths as spec kick-off — without switching views.
2. Follow-up messages in chat can refine or redirect an in-progress agent run conversationally.
3. The Claude SDK path can orchestrate a run programmatically; CLI-based dispatch continues to work unchanged alongside it.

---

## Phase 6: Cost Tracking & Guardrails (WS-G)

**Goal:** Surface token usage and cost per agent run in the timeline and give users configurable limits so they can stay in control of spend across parallel runs.
**Requirements:** COST-01, COST-02, COST-03

### Success Criteria

1. Each agent run in the timeline shows its token usage; entries update in real-time as the agent works.
2. A cumulative session cost figure is visible in the UI at all times during an active session.
3. User can set a soft token or cost limit; when exceeded, a warning or pause is triggered before additional spend occurs.

---

_Last updated: 2026-03-20_
