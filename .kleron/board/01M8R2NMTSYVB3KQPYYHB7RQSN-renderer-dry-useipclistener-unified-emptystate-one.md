---
taskId: 01M8R2NMTSYVB3KQPYYHB7RQSN
title: >-
  Renderer DRY: useIpcListener, unified EmptyState, one markdown.ts,
  model-catalog factory, KleronToolWidget map, DockviewProviders cleanup
status: in-review
priority: medium
labels:
  - hardening
  - dry
workstream: WS47
workstreamId: WS47-8
order: 3
created: '2026-12-01T05:54:02.711Z'
updated: '2026-12-01T20:10:01.565Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream B → B6, bullets 1–5 (placeholder `MOD-8`, D4/D9). Golden Rule #1.

## Scope
- `useIpcListener(subscribe, handler)` replaces the 86 repeated `onMounted`/`onUnmounted` IPC subscription blocks.
- `EditorEmptyState.vue`, `MediaEmptyState.vue`, `ArtifactEmptyState.vue` and `WikiEmptyState.vue` move onto a shared `useRecentDiskFiles` composable plus a `<RecentFilesEmptyState>` component.
- Fold `wikiMd` (`utils/markdownWikilink.ts`) into `utils/markdown.ts`, leaving one theme-sync path. (The Wiki survives WS36, so this isn't Prose work.)
- Put the 4 model-catalog singletons (`useAntigravityModels`, `useOllamaModels`, `useKiroModels`, `useCatalogModels`) on one `createModelCatalogStore` factory with consistent error handling.
- Turn `KleronToolWidget.vue:2-65` (a 15-branch `v-if`) into a `Record<Kind, Component>` map.
- Remove the 3 `<DockviewProviders>` wrapper SFCs (`AgentsPanelWrapper`, `FileExplorerPanel`, `GitPanel`) by wrapping once in `PanelHost.vue`.

**The `PanelHost.vue` change must land before WS48's async-panels card (`PRF-1`).**

## Done when
The renderer behaves the same. Lint, typecheck and tests pass.
