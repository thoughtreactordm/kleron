# AllUrBase

> **Note (Apr 2026):** This PROJECT.md was written for the pre-pivot phase structure (Phases 1-6).
> The project has since pivoted to a panel-based agentic command center with a new milestone roadmap (M1-M5).
> See `docs/pivot/PIVOT.md` for the canonical post-pivot roadmap and `CLAUDE.md` for current active task context.
> Pre-pivot Phases 1-2 (below) are complete. Pivot milestones M1, M2, M2.5 are also complete. M3 is being scoped.

## What This Is

AllUrBase is an Electron desktop **agentic command center** — a panel-based workspace where chat drives agent orchestration, terminals show execution, timelines provide observability, and a built-in wiki/kanban powers spec-driven workflows. It coordinates multiple LLM CLI agents (Claude Code, Cursor Composer) via WebSocket messaging, surfacing their activity in a unified UI.

## Core Value

The full loop closes in-app: write a spec, fan it out to parallel agents in isolated worktrees, watch them work via the timeline, review the output, and merge — without touching a terminal.

## Requirements

### Validated

- ✓ Spec authoring (SPEC view with markdown editor) — existing
- ✓ Agent kick-off from spec (Auto and Confirm modes, sends spec content to CLI via terminal) — existing
- ✓ Terminal panel with multi-tab, PowerShell and Bash support — existing
- ✓ Code editor (Monaco) with syntax highlighting and editing — existing
- ✓ Diff review and version control panel — existing
- ✓ Basic git management (status, stage, commit, branch) — existing
- ✓ Chat view for conversational agent interaction — existing
- ✓ Settings system with runtime Nuxt UI theming and Monaco/xterm bridging — existing
- ✓ File explorer sidebar with toggling and resizing — existing
- ✓ Command palette — existing (Phase 2.9)
- ✓ Ollama integration — model selection, useOllama composable, structured output (Phase 2.9)
- ✓ Terminal splits — multi-pane support with configurable layouts (Phase 2.9)
- ✓ Terminal tab naming — auto-name tabs from shell prompt (Phase 2.9)
- ✓ Draft with Ollama — Ollama-powered commit message drafting in VC panel (Phase 2.9)
- ✓ Insights Mode — natural language file tree filtering via Ollama, saved views, highlight indicators (Phase 2.9)
- ✓ Notion MCP + /task-\* skill workflow for orchestration and task management — existing

### Active

- [ ] Parallel agent execution — fan one spec out to multiple Claude Code CLI processes running in isolated git worktrees simultaneously
- [ ] Git worktree service — app creates and manages worktrees per agent run; user reviews and merges
- [ ] Agent registry and spawn overhaul — track live agents, their status, assigned worktree, and output stream
- [ ] Stream parser and timeline upgrade — parse structured output from agent streams (tool calls, file edits, thinking) into timeline events
- [ ] Timeline panel as first-class surface — unified view of agent activity, git events, orchestrator decisions, and cost/token usage across all running agents
- [ ] App MCP server — AllUrBase exposes an MCP interface agents can call back into for handoffs, state queries, and coordination with the orchestrating agent and human
- [ ] Orchestration protocol — defines how the orchestrating agent decomposes specs, dispatches sub-agents, and routes results back through the MCP server
- [ ] SDK orchestrator integration — Claude SDK as optional orchestration layer (complementary to CLI, not replacing it)
- [ ] Chat as conversational orchestrator — chat view enhanced to dispatch to the same agent infrastructure as spec kick-off, enabling guided/iterative development without a formal spec
- [ ] Cost tracking and guardrails — token usage visible per agent/run in timeline; configurable limits or warnings

### Out of Scope

- Docker or separate server processes — everything runs inside the Electron shell; no new runtimes
- Replacing Claude Code CLI as primary executor — SDK orchestration is additive; terminal-based execution remains the foundation
- Light mode — dark mode only
- Mobile or web — Electron desktop only

## Context

> **Updated Apr 2026:** The project pivoted from editor-lite to agentic command center. Pre-pivot Phase 2.9 and the GSD phases below are historical. The active roadmap is the pivot milestone structure (M1-M5) in `docs/pivot/PIVOT.md`.

**Completed (pre-pivot):** Phase 2.9 (QoL Polish Pass #2) — command palette, Ollama integration, terminal splits and tab naming, Draft with Ollama, Insights Mode.

**Completed (post-pivot):** M1 (The Pivot — panel system, chat promotion, EditorPanel, MarkdownPanel, view removal), M2 (Context-Aware — context cards, drag-to-chat, preview/insights panel extraction), M2.5 (QoL Polish — command palette expansion, keyboard shortcuts, settings cleanup).

**Current:** M3 (Upgraded Chat) is being scoped — SQLite persistence, multi-chat, diff cards, Timeline ↔ Chat bidirectional flow, prompt chaining, response parsing. Full spec: `docs/m3/M3-SPEC.md`.

The Notion MCP + /task-\* skill workflow is the established task management approach and must be preserved.

## Constraints

- **Architecture**: Electron IPC boundary enforced — worktree/agent management lives in main process; renderer surfaces state only
- **Runtime**: No Docker, no separate servers — everything runs inside the Electron shell
- **Executor**: CLI-first — Claude Code CLI remains the primary executor; SDK orchestration is additive
- **Workflow**: Notion MCP + /task-\* skills must continue working as-is throughout Phase 3
- **Stack**: Electron via electron-vite, Vue 3, @nuxt/ui v4, Tailwind CSS v4, TypeScript throughout

## Key Decisions

| Decision                                | Rationale                                                                                                                    | Outcome   |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------- |
| App MCP Server as coordination backbone | Agents need a channel to hand off state to the orchestrator and timeline without tight coupling to app internals             | — Pending |
| App creates worktrees, user merges      | Preserves human review and control at the merge boundary; avoids auto-merge complexity in v1                                 | — Pending |
| CLI stays primary executor              | SDK orchestration is additive; existing terminal-based flow is battle-tested and must not regress                            | — Pending |
| Chat as soft orchestration layer        | Conversational/iterative workflows need a different entry point than formal spec kick-off; same infrastructure, different UX | — Pending |

---

_Last updated: 2026-03-19 after Phase 2.9 (complete-phase-29) completion_
