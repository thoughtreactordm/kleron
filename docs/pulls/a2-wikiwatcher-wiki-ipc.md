# A2: WikiWatcher and renderer IPC bridge

**Branch:** `0.9/a-wiki-engine`
**Card:** `01KTS46CS8EA7SJD1B9Q0BH2JJ` — A2: WikiWatcher + wiki IPC handlers + preload
**Phase:** 0.9 / Phase A — Wiki Engine

## Summary

Completes the renderer-facing and live-index portions of the Phase A wiki engine. The branch also contains the required A1 foundation: shared wiki contracts, vault CRUD, search, link resolution, backlinks, and the incremental index service.

- **Live vault index** — Adds a debounced chokidar watcher for `.kleron/wiki` that coalesces add/change/unlink events, updates `WikiService` incrementally, and broadcasts `wiki:changed` once per batch.
- **Kanban-aware resolution** — Extends `KanbanWatcher` with a main-process change subscription so card edits trigger a debounced card-node reindex and refresh title-based wikilink resolution.
- **Project lifecycle wiring** — Starts, re-points, and stops the wiki watcher for project selection, startup restore, project close, and app shutdown.
- **Wiki IPC surface** — Registers list/read/create/update/search/resolve/backlinks/index handlers and exposes matching typed preload methods plus `onWikiChanged`.
- **Focused coverage** — Adds watcher tests for event coalescing, incremental removal, Kanban reindexing, and teardown; retains A1's CRUD/index/resolution/search suite.

## Files Changed

- `src/shared/wiki.ts` — Shared wiki document, link, index, resolution, search, and channel contracts from A1
- `src/main/services/WikiService.ts` — Electron-free vault CRUD, search, resolution, backlinks, and incremental index from A1
- `src/main/services/WikiService.test.ts` — A1 service coverage
- `src/main/services/WikiWatcher.ts` — Debounced vault watcher and Kanban-triggered card reindex
- `src/main/services/WikiWatcher.test.ts` — Watcher batching, reindex, removal, and teardown coverage
- `src/main/services/KanbanWatcher.ts` — Main-process subscription hook for `kanban:changed`
- `src/main/ipc/wikiHandlers.ts` — Eight renderer-facing wiki handlers
- `src/main/ipc/projectHandlers.ts` — Wiki watcher project-switch lifecycle
- `src/main/index.ts` — Wiki handler registration, startup restore, and shutdown cleanup
- `src/preload/index.ts` — Typed wiki bridge methods and `wiki:changed` listener
- `src/preload/index.d.ts` — Renderer API declarations

## Test Plan

- [x] `npm run test:run -- src/main/services/WikiWatcher.test.ts src/main/services/WikiService.test.ts` — 34 tests pass
- [x] `npm run lint` — zero errors; six existing `vue/no-v-html` warnings remain
- [x] `npm run typecheck` — Node and renderer typechecks pass
- [x] `npm run build` — Electron main, preload, and renderer production builds pass
- [x] Verify rapid add/change events collapse to one index update and one `wiki:changed` notification
- [x] Verify unlink removes the indexed node
- [x] Verify `kanban:changed` reindexes card titles once per debounce window
- [x] Isolated Electron probe: all eight preload methods round-trip successfully
- [x] Isolated Electron probe: external vault edit emits `wiki:changed` and refreshes the indexed title
- [x] Isolated Electron probe: card rename resolves through the new title and invalidates the old title
