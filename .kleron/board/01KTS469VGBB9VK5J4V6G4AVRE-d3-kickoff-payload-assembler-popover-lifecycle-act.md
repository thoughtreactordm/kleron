---
taskId: 01KTS469VGBB9VK5J4V6G4AVRE
title: D3 — Kickoff + payload assembler + popover lifecycle actions
status: in-progress
priority: high
labels:
  - phase-d
  - renderer
  - anthropic
order: 0
created: '2026-06-10T19:17:26.863Z'
updated: '2026-06-11T20:48:30.680Z'
agent: anthropic/claude-opus-4-8
effort: high
branch: 0.9/d-lifecycle
dependsOn:
  - C4
  - D1
blocks:
  - D4
  - A3
---
**Agent:** Anthropic `claude-opus-4-8` (effort: high) — orchestration-heavy renderer logic wiring worktrees, streams, bindings, and card state.

**Goal:** Turn a card into running agent work: kickoff assembles a payload, creates a worktree, routes the stream, binds the card, and moves it to in-progress. The card popover gains the bound-card lifecycle actions.

### Scope
- New `src/renderer/src/composables/useKickoff.ts`: `kickoffCard(card, agent, effort, mode)`.
  - Payload = preamble (taskId, title, lifecycle/sign-off rules: in-review on push, blocked when stuck, triage kinds, done rules) + card body + wikilink expansion via an **injectable resolver** — ship a **no-op stub resolver** here; A3 swaps in the real one.
  - Reuse existing worktree creation + stream routing. Bind `taskId → worktree` (D1 IPC). Move card → `in-progress` (gated by `kanban.moveToInProgressOnKickoff`). Re-kickoff of an already-bound card prompts an orphan warning.
- `KanbanCardPopover.vue` (extends C4): Kickoff dropdown mirroring AgentsPanel controls; bound-card actions — Run preview (`stores/previewSessions.ts` `startForWorktree`), Merge, Delete worktree (reuse `useWorktreeActions.ts`), and a worktree status line (join `stores/worktrees.ts` + `stores/agentRuns.ts`).
- `KanbanCard.vue` (extends C4): worktree badge (bound / running / merge-ready).
- Palette/shortcuts: `kanban:kickoff-card`.
- **Settings:** `kanban.autoDoneOnMerge` (true), `kanban.moveToInProgressOnKickoff` (true). (`kanban.swarmConcurrency` is D4's.) 6-touchpoint registration incl. `useSettingsSearch.ts`.

> Depends on **C4** (popover/card components exist) and **D1** (binding IPC). Overlaps C4's files — rebase on merged C4. The kickoff resolver seam is the integration point for **A3**: keep it a single injected function with a clean signature.

### Verify
- `npm run lint && npm run typecheck`
- Unit: payload assembler with the stub resolver (preamble + body, no expansion); orphan re-kickoff guard.
- Manual: kickoff a card → worktree created + card in-progress + binding visible + badge shows; agent moves card → in-review via gated MCP; agent → done rejected, `humanInstructed` passes; Merge from popover → auto-done + preview teardown.

### Lifecycle / sign-off
Branch `0.9/d-lifecycle`. Push → **in-review**. Context: `docs/pkm/design.md` Phase D "Renderer". Related: [[d1-worktree-binding-and-merge-automation]], [[c4-kanban-panel-components-and-registration]], [[a3-wiki-mcp-tools-and-kickoff-resolver]], [[orchestration]].
