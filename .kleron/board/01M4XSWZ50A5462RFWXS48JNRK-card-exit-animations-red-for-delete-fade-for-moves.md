---
taskId: 01M4XSWZ50A5462RFWXS48JNRK
title: 'Card exit animations: red for delete, fade for moves'
status: in-progress
priority: medium
labels:
  - kanban
  - ux
  - perf
  - 0.26.x
workstream: WS30
workstreamId: WS30-4
effort: medium
order: 127
created: '2026-10-14T18:13:24.766Z'
updated: '2026-10-22T15:58:57.582Z'
---
**Goal:** Animate cards out smoothly instead of shedding many DOM nodes in a single frame. Spec: [[spec-kanban-upgrades]] §7 A5 (decision P2).

### Current
- Cards are a keyed `v-for` on `taskId` (`KanbanColumn.vue:220-234`) with no `TransitionGroup`. Delete and move go through the store (`stores/kanban.ts:323`, `558-561`) → `refresh()` → the card drops from the computed list and unmounts.
- Streams view uses `useVirtualizer` (`KanbanStreamsView.vue:45-66`, `99-108`).

### Scope
- The store records **removal intent** per taskId (`'delete' | 'move'`) before `refresh()`, so the leave hook knows which style to use. Clear the intent after the leave finishes.
- `TransitionGroup` around the card list:
  - delete/archive → red tint (`bg-error/10`, `ring-error`-ish via Nuxt UI semantic utilities), then height collapse + fade
  - move out of the visible column or filter → neutral fade + height collapse
- Bulk removals over a threshold (e.g. >8) are staggered and capped (total ≤ ~400 ms), so DOM removal spreads across frames.
- `prefers-reduced-motion` → instant.
- Streams view: fade rows where the virtualizer allows it; otherwise leave it instant and document that in the spec.
- No `<style scoped>`. Use Tailwind transition utilities / TransitionGroup class props.

### Verify
- Delete one card: red tint, then collapse. Move a card to a collapsed or filtered column: neutral fade.
- Bulk-delete 30 cards: no long frame (check the Performance panel), and the animation stays smooth.
- Reduced motion: instant.
- `npm run lint && npm run typecheck`

### Lifecycle
0.26.x patch. Push → in-review.
