---
taskId: 01KXXP9YQPGNYTRMWG883W3BKG
title: LM-12 · Ouro panel scaffold (Vue Flow canvas)
status: in-progress
priority: high
labels:
  - ui
  - renderer
  - panel
workstream: WS13
workstreamId: WS13-11
dependsOn:
  - 01KXXP8X1KTXE73MXE07VYP5R1
  - 01KXXP7FPPMC3EBR9WRQW01CD4
effort: medium
order: 10
created: '2026-07-19T17:20:43.253Z'
updated: '2026-07-23T23:10:04.910Z'
---
**Phase 4 — Canvas (renderer). Biggest UI phase starts here.**

**Intent:** A dockable Ouro panel with an empty, pannable Vue Flow canvas + every panel-registration touchpoint.

**Touch:**
- add `@vue-flow/core` dependency
- new `src/renderer/src/components/panels/OuroPanel.vue`
- register component in `layout/PanelHost.vue` `components` map
- add metadata to `@shared/panels` (actions auto-wire via `usePanelCommands.ts`)
- add to the layout-preset array; optional shortcut in `App.vue`

**Style:** Nuxt UI semantic utilities + `type-*` classes, **no `<style scoped>`** (per nuxt-ui-no-scoped-css memory). Theme via `useThemeSync` conventions.

**AC:** empty canvas opens as a dockable panel + command-palette entry; pan/zoom/minimap work; themes with light/dark.

⚠ shared-files: `PanelHost.vue` / `@shared/panels` / `usePanelCommands.ts` — serialize vs other panel cards.
