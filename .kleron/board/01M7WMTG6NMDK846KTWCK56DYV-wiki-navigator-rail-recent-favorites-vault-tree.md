---
taskId: 01M7WMTG6NMDK846KTWCK56DYV
title: 'Wiki navigator rail: Recent, Favorites, vault tree'
status: backlog
priority: high
labels:
  - p1
workstream: WS36
workstreamId: WS36-2
dependsOn:
  - 01M7WMTB9HS1JCTCW8A98Z203M
order: 2
created: '2026-11-20T14:12:32.083Z'
updated: '2026-11-20T14:12:32.083Z'
---
Spec: [[spec-wiki-absorbs-prose]] (P1.2, D5).

- Add a left rail inside `WikiPanel.vue`, adapted from `ProseNavigator.vue` and `ProseNavSection.vue`, with three sections: **Recent**, **Favorites** (a star toggle) and a **vault tree** of `.kleron/wiki` folders. Leave a slot for Pinned (WS36-6).
- Build it on the shared `FileTreeRoot.vue`. Don't add a new tree component.
- Label docs by **title**, with the filename in a tooltip.
- Support drag to reorder and move (persisted to `wiki.json` order), and dragging a doc onto chat as context.
- Make the rail collapsible through a new `wiki.rails.navigator` setting (schema, metadata `tier`, `SettingsWiki`) and a palette toggle.

**Depends on:** WS36-1.
