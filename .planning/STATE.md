---
gsd_state_version: 1.0
milestone: v1.0
milestone_name: milestone
status: in-progress
last_updated: '2026-04-29'
progress:
  total_phases: 6
  completed_phases: 2
  total_plans: 17
  completed_plans: 17
note: >
  GSD phases 1-2 (pre-pivot) are complete. The project pivoted to a panel-based
  agentic command center in Apr 2026 with a new milestone structure (M1-M5).
  M1 (The Pivot), M2 (Context-Aware), and M2.5 (QoL Polish) are complete.
  M3 (Upgraded Chat) is being scoped. See docs/pivot/PIVOT.md for the canonical roadmap and docs/m3/M3-SPEC.md for the M3 spec.
---

# Project State

> **Note (Apr 2026):** This GSD state file tracks the pre-pivot phase structure (Phases 1-6).
> The project now follows the **pivot milestone roadmap** (M1-M5) defined in `docs/pivot/PIVOT.md`.
> The pre-pivot phases below are historical. Current status: **M3 — Self-Contained** is being scoped.

## Project Reference

See: .planning/PROJECT.md (updated 2026-03-19, pre-pivot)
See: docs/pivot/PIVOT.md (canonical post-pivot roadmap)

**Core value:** AllUrBase is an agentic command center — a panel-based workspace where chat drives agent orchestration, terminals show execution, timelines provide observability, and built-in wiki/kanban powers spec-driven workflows.
**Current focus:** M3 — Upgraded Chat (scoping phase). Full spec: `docs/m3/M3-SPEC.md`

---

## Phase Status

| Phase | Name                                    | Status     | Plans |
| ----- | --------------------------------------- | ---------- | ----- |
| 1     | Complete Phase 2.9                      | ● Complete | 9/9   |
| 2     | Stream Parser & Worktree Foundation     | ● Complete | 5/5   |
| 3     | Agent Registry & Orchestration Protocol | ○ Pending  | 0/8   |
| 4     | App MCP Server                          | ○ Pending  | 0/4   |
| 5     | SDK Orchestrator & Chat Dispatch        | ○ Pending  | 0/3   |
| 6     | Cost Tracking & Guardrails              | ○ Pending  | 0/3   |

---

## Current Phase

**Phase 2** — Stream Parser & Worktree Foundation (WS-A + WS-B)
Status: Complete

### Requirements in scope

- TMLN-01: Timeline types and stream parser extension
- TMLN-02: Timeline event type visual distinction
- TMLN-03: Timeline session history persistence
- TMLN-04: Timeline history loads on project open
- WTREE-01: Git worktree creation per agent run
- WTREE-02: Active worktrees visible in UI
- WTREE-03: Diff review and merge/discard from completed worktree
- WTREE-04: Worktree cleanup after merge/discard

### Blockers

None identified.

---

## Decisions Log

| Date       | Decision                                                                                                                                              | Rationale                                                                                                                                |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-03-19 | Phase 2 groups WS-A (Stream Parser) and WS-B (Worktrees) together                                                                                     | Both have no upstream dependencies; combining them delivers a complete observable infrastructure layer before adding orchestration logic |
| 2026-03-19 | Phase 3 groups WS-D (Agent Registry) and WS-C (Orchestration Protocol) together                                                                       | Registry is a prerequisite for orchestration; both depend on WS-A+WS-B and are logically coupled as the coordination layer               |
| 2026-03-19 | WS-E (App MCP Server) is its own phase                                                                                                                | It depends on both WS-C and WS-D completing first; isolating it makes the integration surface reviewable before SDK/Chat builds on top   |
| 2026-03-19 | WS-F (SDK/Chat) and WS-G (Cost/Guardrails) are separate final phases                                                                                  | Both depend on MCP server; WS-G is cross-cutting and can ship independently after WS-F                                                   |
| 2026-03-19 | Use provide/inject to pass insightsView down to FileTreeNode                                                                                          | Avoids prop-drilling through the recursive file tree component                                                                           |
| 2026-03-19 | Highlight dot placed before file icon using a narrow bg-primary bar                                                                                   | Visually distinct accent without overloading the icon or text color                                                                      |
| 2026-03-19 | Use ignoreFilter: true on commands group in UCommandPalette                                                                                           | Prevents double-filtering against raw '>' prefix; effectiveQuery already strips it                                                       |
| 2026-03-19 | Collapse PTY \\r overwrites by splitting lines on \\r and taking last segment                                                                         | Simulates cursor-rewind so multi-char command names survive pattern matching                                                             |
| 2026-03-19 | Set label:'' on regular tabItems so UTabs renders no built-in label span                                                                              | #leading slot is sole rendering path for tab title text; prevents duplication                                                            |
| 2026-03-19 | Replace \_\_unsaved sentinel with savedViews.some() membership check for isSaved computed in InsightsPopover                                          | More reliable than name format sentinel regardless of what Ollama returns as view name                                                   |
| 2026-03-20 | Used fs/promises (not node: prefix) imports in WorktreeService                                                                                        | Matches project import convention established in src/main/index.ts                                                                       |
| 2026-03-20 | listWorktrees returns partial WorktreeInfo with empty agentLabel/terminalId                                                                           | Git only has branch/path data; renderer store owns live status and agent metadata                                                        |
| 2026-03-20 | mergeWorktree auto-aborts on conflict detection                                                                                                       | Leaves repo in clean state; user resolves conflicts manually via terminal then retries                                                   |
| 2026-03-20 | FILE_EDIT_TOOLS/SHELL_CMD_TOOLS Set constants route tool names to agent:file-edit/agent:shell-cmd                                                     | Deterministic O(1) routing; all other tools fall through to agent:tool-use                                                               |
| 2026-03-20 | processStreamEvent returns ParsedEventResult[] for multi-block assistant messages                                                                     | A single assistant event can contain thinking + text + tool_use blocks; array return emits all as discrete timeline events               |
| 2026-03-20 | Token counts accessed from event.usage.input_tokens not top-level fields                                                                              | Anthropic API nests usage counts; event.total_cost_usd is top-level but token counts are nested                                          |
| 2026-03-20 | Worktree filter overrides type filter entirely in filteredEvents getter                                                                               | activeWorktreeFilter bypasses type chips for clear single-worktree event scoping                                                         |
| 2026-03-20 | TimelineRunSession[] persistence format with flatMap on load                                                                                          | Preserves run session structure for future querying while keeping store shape unchanged                                                  |
| 2026-03-20 | Persistence failures are non-fatal (try/catch swallows errors)                                                                                        | Timeline is visibility only; storage errors must never break the UI                                                                      |
| 2026-03-20 | Worktree creation uses temp UUID then updates terminalId after openTab                                                                                | Avoids coupling worktree creation to terminal store internals                                                                            |
| 2026-03-20 | Worktree creation failure is non-fatal with warning toast                                                                                             | Ensures agents can still run even if worktree setup fails                                                                                |
| 2026-03-20 | handleWorktreeReview wires directly into review store inline                                                                                          | Keeps integration simple and co-located with the UI trigger                                                                              |
| 2026-03-21 | getWorktreeDiff uses two-strategy approach: committed branch diffs first, then uncommitted worktree changes via git -C                                | Agents rarely commit; working-tree detection is the primary path                                                                         |
| 2026-03-21 | mergeWorktree auto-commits uncommitted changes before merging; returns merged:false for truly empty worktrees                                         | Callers need to distinguish real merges from no-ops to show correct toast                                                                |
| 2026-03-21 | fsReadFile used to read uncommitted new files from worktree disk in handleWorktreeReview fallback                                                     | Already exists in preload bridge; avoids adding new IPC for a simple file read                                                           |
| 2026-03-21 | Use timelineKey() path sanitization instead of disabling accessPropertiesByDotNotation globally                                                       | Avoids breaking existing store.get dot-path calls throughout main-process code                                                           |
| 2026-03-21 | Eager persistAll on addEvent (3s debounce) decouples timeline persistence from terminal exit handler lifecycle                                        | persistCurrentRun depended on exit handler which races with before-quit; debounced eager writes are independent of process lifecycle     |
| 2026-03-21 | UCollapsible auto-toggles on default slot click in Nuxt UI v4 — manual @click handler caused double-toggle; removal fixed WorktreeSection collapsible | CollapsibleRoot wraps default slot in CollapsibleTrigger(as-child); explicit @click was redundant and canceled each click                |
| 2026-03-21 | Icon-only variant=soft size=2xs buttons replace text link CTAs in WorktreeRow                                                                         | Pipe-separated text links were visually inconsistent with the row; icon-only with UTooltip is compact and accessible                     |

---

_State initialized: 2026-03-19_
_Last updated: 2026-03-21 — Completed 02-06-PLAN.md (gap closure: stream parser fixes + worktree UI: CTA buttons + collapsible)_
