---
taskId: 01M7DXACSVNAFSAXHPC31YGZ52
title: 'Renderer: per-space store state'
status: in-review
priority: high
labels:
  - p2
workstream: WS35
workstreamId: WS35-11
dependsOn:
  - 01M7DX9XGQD99CAX7GDXYD6V0M
order: 14
created: '2026-11-14T20:52:25.017Z'
updated: '2026-11-14T22:40:35.260Z'
---
Spec: [[spec-hub]] (H2, H21; P2 findings "What has to become per space", card P2-c).

Every live space keeps its renderer state (H21). It's about 14 MB of heap per busy space, and it's where background terminal output, chat streams and permission prompts land.

## Scope
- Project-scoped stores keep their state keyed by space id. `useProjectLifecycle` open/close becomes a space's open/close, not "switch".
- Start with the stores that carry live work:
  - `app.currentProject` and the workspace mirror
  - chat: `_spaceConvId` becomes one focus per space. Keep the WS20-10 LRU; its bound-panel protection already spans grids.
  - terminal groups: stop `killAll` on a switch (main keeps the PTYs)
  - code: `editorRefs` is keyed by the fixed `PRIMARY_EDITOR_INSTANCE_ID`
  - layout: `dockviewApi`, `restoreGeneration` and the mode flags
- Then the rest: git, kanban, wiki, prose, preview sessions and config, worktrees, task bindings, agent runs, background tasks, the insights feed, review and todo.
- Use the `*For(id)` accessor pattern, not focused projections (see the chat-store focused-projection trap).

## Done when
- Switching from space A to B and back keeps A's terminals running and their output, A's chat focus and A's editor tabs.
- Background terminal data and chat stream events for A land in A's state while B is visible.
- Store tests cover two spaces side by side.
