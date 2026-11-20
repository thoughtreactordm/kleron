---
taskId: 01M7WMW0D1VD8DJAZHX2PBRFY3
title: Remove the Prose panel
status: backlog
priority: medium
labels:
  - p3
workstream: WS36
workstreamId: WS36-15
dependsOn:
  - 01M7WMVTWMWPC9P2THSFX7R66A
  - 01M7WMVQRDJB0Z6GFB3WGJY8XM
order: 15
created: '2026-11-20T14:13:21.439Z'
updated: '2026-11-20T14:13:21.439Z'
---
Spec: [[spec-wiki-absorbs-prose]] (P3.15). Last card. Everything Wiki needs from Prose must already be ported.

Remove:
- the panel registry entry and popout map; alias the `prose` panel id to `wiki` so saved layouts and pop-outs resolve
- Prose shortcuts, palette commands and menu entries. Ctrl+Shift+M now belongs to Wiki.
- the `prose.*` settings, migrated to `wiki.*` where a counterpart exists, along with their metadata tiers, `SettingsProse.vue` and the settings tab
- `proseHandlers`, the preload bridge, `proseRecent` storage, the Prose watchers, and `stores/prose.ts` with the leftover `useProse*` composables (anything WS36 shared, keep under a wiki or shared name)
- the Agents panel's "Prose AI" label
- `spec-prose-panel` and WS27, marked superseded

Run `npm run lint && npm run typecheck` and the tests. Grep for `prose` leftovers.

**Depends on:** WS36-13, WS36-14.
