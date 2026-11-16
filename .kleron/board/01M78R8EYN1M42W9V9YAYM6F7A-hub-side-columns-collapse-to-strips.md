---
taskId: 01M78R8EYN1M42W9V9YAYM6F7A
title: Hub side columns collapse to strips
status: in-review
priority: medium
labels:
  - p1
workstream: WS35
workstreamId: WS35-6
dependsOn:
  - 01M78R7WM1T4PR46WW1VA2YBWP
  - 01M78R81N38GZK7XBX3TJQ4346
order: 11
created: '2026-11-12T20:47:46.643Z'
updated: '2026-11-14T06:58:10.520Z'
---
Spec: [[spec-hub]] (H6, H16, H18, H19, Navigation). Mockup: `docs/plans/hub-layouts/proposal-b-chat-first.html` (collapsed wings).

The strip proof (`767faf29`) built the Spaces half: `SpacesStrip` / `SpacesStripShell` (standalone, shared by the in-space strip and the folded Hub column), `SpaceTile` with `SpaceMark` (the project's icon or a two-letter monogram), and `SpacePeek` as a hover `UPopover` joined to its tile as a tab (`useTabJoin`). The Hub column folds into the strip in place in `App.vue`'s left slot. The order is frozen under the pointer, focus or an open peek. This card puts the strip on real data and adds the right column's collapse.

## Scope
- **Spaces strip on the registry.** Build tiles from the registry (WS35-1) instead of the mock spaces. Hub button, then pinned spaces in `pinOrder` slots (live ones with a dot, the others dimmed), a gap, then the unpinned live spaces.
- **Keep the H19 sort.** The proof's `orderStrip` already sorts by oldest unresolved attention, then opened order. Keep it as is. In P1 only the current space is live, so it behaves like opened order until P3 supplies the feed.
- **Peek in P1:** location, branch and last opened. Hide Suspend and the live sections (agents, dev servers, board) until P2. Pin/Unpin may stay.
- **Right column collapse** (not in the proof): it collapses to Vivi's glyph with a badge for unread feed items, and expands back. It's also the fallback at narrow widths: today the column is `hidden lg:flex` and just disappears below `lg`, so below `lg` it shows the glyph instead.
- **Persistence.** The proof keeps `hubColumnExpanded` and the right column's state only in memory. Persist both across restarts (settings keys, coordinated with WS35-8).
- Transparent background (canvas shows through) with no border of its own (H18).

## Done when
- Collapsing and expanding has no layout jump in the centre chat.
- Keyboard: Tab reaches each tile, focus opens the peek, Enter switches.
- No mock spaces remain in the strip.
- Lint and typecheck pass.
