---
taskId: 01M4XM3NMKXDV86NZY5TKP3DJ9
title: Generalize ProseNavTree into a shared file tree
status: in-review
priority: high
labels:
  - explorer
  - prose
  - refactor
workstream: WS29
workstreamId: WS29-3
order: 2
created: '2026-10-14T16:32:12.946Z'
updated: '2026-10-22T16:51:48.216Z'
---
Spec: [[spec-explorer-overhaul]] (D2).

Turn `src/renderer/src/components/panels/prose/ProseNavTree.vue` (a UTree wrapper with drop zones, an inline `edit` slot, context menus and hover-expand) into a prose-neutral shared component (working name `FileNavTree`, e.g. under `components/files/`).

- Neutral item type: rename `ProseNavItem` to a shared `FileNavItem` and keep the `kind` union. Make the drag MIME neutral (keep accepting the old one if anything persists it). Move drag-to-chat card creation behind a prop or callback, so it doesn't call `useProseContext` directly.
- New opt-in props: `multiple` (Reka multi-select, with `model-value` as an array), `dropZones: ('before'|'after'|'into')[]` (Prose passes all three; the Explorer passes `['into']`), `rowSlot`/trailing slots for git badges and hover actions, and a `decorate(item)` hook for row classes (git colour, ignored dimming).
- Generalize `useProseDirs` into a shared directory-listing composable if the Explorer needs the same lazy load/refresh (it does). Leave a thin Prose alias rather than duplicating it.
- Prose must behave identically. Verify reorder, move, inline create/rename, drag-to-chat and context menus in the Prose navigator.

Lint and typecheck pass, and there are no Prose regressions.
