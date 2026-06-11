---
taskId: 01KTS46CS8EA7SJD1B9Q0BH2JJ
title: A2 — WikiWatcher + wiki IPC handlers + preload
status: in-review
priority: medium
labels:
  - phase-a
  - backend
  - main
  - openai
order: 1
created: '2026-06-10T19:17:26.863Z'
updated: '2026-06-11T18:32:07.013Z'
agent: openai/gpt-5.4
effort: high
branch: 0.9/a-wiki-engine
dependsOn:
  - A1
blocks:
  - B1
  - B2
---
**Agent:** OpenAI `gpt-5.4` (effort: high) — watcher + IPC wiring mirroring an existing pattern.

**Goal:** Expose `WikiService` to the renderer and keep the link index live as files change.

### Scope (new files only)
- `src/main/services/WikiWatcher.ts`
- `src/main/ipc/wikiHandlers.ts` + preload bridge additions

> Depends on **A1** (`WikiService`, `wiki:changed`, types). Clone `src/main/services/KanbanWatcher.ts` for the watcher.

### Spec
- **`WikiWatcher.ts`:** chokidar watcher over the vault → incremental index update + `wiki:changed` broadcast. Also re-index card titles on the existing `kanban:changed` event (board card titles feed wiki resolution). Idempotent index updates, debounced to avoid feedback loops on agent writes.
- **`wikiHandlers.ts` + preload:** `wikiList`, `wikiRead`, `wikiCreate`, `wikiUpdate`, `wikiSearch`, `wikiResolveLink`, `wikiGetBacklinks`, `wikiGetIndex`. `wikiGetIndex` returns `{ name, title, kind: 'wiki' | 'card' }[]` for renderer-side autocomplete + the sync render mirror (B2).

### Verify
- `npm run lint && npm run typecheck`
- Manual: edit a vault file externally → `wiki:changed` fires + index reflects it; rename a board card → wiki resolution updates via the `kanban:changed` re-index; each IPC method round-trips from a renderer console probe.

### Lifecycle / sign-off
Branch `0.9/a-wiki-engine`. Push → **in-review**. Context: `docs/pkm/design.md` Phase A "Main". Related: [[a1-wiki-types-and-wikiservice]], [[orchestration]].
