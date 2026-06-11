---
taskId: 01KTS46ATRZ1FZ0DEFTW1XBQGR
title: D4 — Swarm dispatch (Fire-all-To-Do + FIFO queue)
status: in-review
priority: medium
labels:
  - phase-d
  - renderer
  - openai
order: 0
created: '2026-06-10T19:17:26.863Z'
updated: '2026-06-11T21:58:01.097Z'
agent: openai/gpt-5.4
effort: high
branch: 0.9/d-lifecycle
dependsOn:
  - C4
  - D3
blocks: []
---
**Agent:** OpenAI `gpt-5.4` (effort: high) — bounded concurrency queue logic + a modal; builds on D3's kickoff.

**Goal:** Dispatch every To Do card as worktree agent work under a concurrency cap, with a FIFO queue draining as runs finish.

### Scope
- New `src/renderer/src/components/panels/kanban/KanbanSwarmDialog.vue` (UModal): checkbox list of To Do cards, agent/effort selector, cap display.
- New `src/renderer/src/composables/useSwarmDispatch.ts`: renderer-side FIFO queue. Dispatch up to `kanban.swarmConcurrency` (default 3) via D3's `kickoffCard`. Dequeue on run-terminal events from `stores/agentRuns.ts` (completion AND failure). Per-run cancel/skip. Queue badge on `KanbanToolbar.vue` (wires the C4 Fire-all-To-Do stub). **Always worktree mode — never FAFO.** The queue dies with the window — document this.
- Palette/shortcuts: `kanban:fire-todo`.
- **Settings:** `kanban.swarmConcurrency` (default 3) — 6-touchpoint registration incl. `useSettingsSearch.ts`.

> Depends on **D3** (`kickoffCard`) and **C4** (toolbar stub + dialog mount). No overlap analysis between cards in v1 — forced worktrees prevent collision.

### Verify
- `npm run lint && npm run typecheck`
- Unit: queue logic — 5 cards, cap 3 → 3 dispatch, 2 queued, dequeue on each terminal event; cancel/skip removes from queue.
- Manual: Fire-all-To-Do → confirm dialog → 3 run, 2 queue, completing one dispatches the next; queue badge updates.

### Lifecycle / sign-off
Branch `0.9/d-lifecycle`. Push → **in-review**. Context: `docs/pkm/design.md` Phase D "Swarm". Related: [[d3-kickoff-payload-and-popover-lifecycle-actions]], [[orchestration]].
