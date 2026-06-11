---
taskId: 01KTS467X0DZZD98BQK0Z62K5F
title: D1 — Card↔worktree bindings (SQLite) + merge→done automation
status: in-progress
priority: high
labels:
  - phase-d
  - backend
  - main
  - anthropic
order: 0
created: '2026-06-10T19:17:26.863Z'
updated: '2026-06-11T18:29:44.139Z'
agent: anthropic/claude-opus-4-8
effort: high
branch: 0.9/d-lifecycle
dependsOn:
  - C1
blocks:
  - D3
---
**Agent:** Anthropic `claude-opus-4-8` (effort: high) — main-process + SQLite migration + merge-race correctness; the riskiest backend card.

**Goal:** Persist card↔worktree bindings app-locally and automate `done` on a verified worktree merge. Never store binding state in frontmatter.

### Scope
- New SQL migration under `src/main/services/migrations/sql/` → `task_worktrees(task_id PK, worktree_id, conversation_id, created_at)` in ChatDatabase (copy the existing chat↔worktree binding migration pattern).
- `src/shared/kanban.ts`: add `TaskWorktreeBinding` type. **NOTE: this file overlaps C1** — rebase on the merged C1 branch first and append only; do not touch C1's exports.
- `src/main/ipc/` new handlers: `task:bindWorktree`, `task:unbindWorktree`, `task:listBindings` + preload bridge + `task:bindings-changed` broadcast.
- `src/main/ipc/worktreeHandlers.ts` / `src/main/services/WorktreeService.ts`: **merge automation** — after a merge succeeds (post the auto-commit fallback path), look up binding by `worktreeId` → `KanbanService.updateCard(taskId, { status: 'done' })` + unbind. Discard → unbind only, leave status untouched, emit a toast. On project open, prune stale bindings against the live worktree list.

### Spec notes
- The merge→done write happens after merge finality; the kanban watcher + store refetch will reconcile the UI — do not try to also push an optimistic UI update from main.
- Binding CRUD must be idempotent; unbinding a missing binding is a no-op.

### Verify
- `npm run lint && npm run typecheck`
- Unit: binding CRUD (create/list/unbind/prune). Manual: bind a card to a worktree, merge → card auto-moves to done + binding removed; discard → binding removed, status unchanged + toast; reopen project with a deleted worktree → stale binding pruned.

### Lifecycle / sign-off
Branch `0.9/d-lifecycle` (cut after Phase C merges). Push → **in-review**. Context: `docs/pkm/design.md` Phase D "Data"/"Main/IPC". Related: [[c1-kanban-schema-and-service-migration]], [[d3-kickoff-payload-and-popover-lifecycle-actions]], [[orchestration]].
