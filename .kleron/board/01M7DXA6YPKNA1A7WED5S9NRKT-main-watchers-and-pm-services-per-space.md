---
taskId: 01M7DXA6YPKNA1A7WED5S9NRKT
title: 'Main: watchers and PM services per space'
status: in-review
priority: high
labels:
  - p2
workstream: WS35
workstreamId: WS35-10
dependsOn:
  - 01M7DX9XGQD99CAX7GDXYD6V0M
order: 13
created: '2026-11-14T20:52:19.028Z'
updated: '2026-11-14T22:08:46.953Z'
---
Spec: [[spec-hub]] (P2, H2; P2 findings, card P2-b).

A hidden space keeps watching its files and board (H2). Today every PM service is bound to the one current project.

## Scope
- `FileWatcherService`: roots become additive per space. Today `start()` replaces the whole set.
- The kanban, wiki, workstream and prose watchers run per root, not as single module-level watchers that `start` replaces.
- `wikiService`'s link cache is keyed by root (`kleron-tools/core.ts` notes it isn't).
- `kanbanService`, `workstreamService`, `wikiService`, `proseConfigService` and `artifactStoreService` resolve their root per call through the `toolRoot` / `kanbanFor` seam, not `getCurrentProjectPath()`.
- Every event sent to the renderer (file change, git status, kanban/wiki/workstream changed) carries its space id.

## Done when
- With two live spaces, editing a card file in the hidden one emits a kanban-changed event tagged with that space, and the visible board doesn't reload.
- No service other than the visible-space resolvers reads `getCurrentProjectPath()` for background work.
