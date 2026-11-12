---
taskId: 01M78R8EYN1M42W9V9YAYM6F7A
title: Hub side columns collapse to strips
status: todo
priority: medium
labels:
  - p1
workstream: WS35
workstreamId: WS35-6
dependsOn:
  - 01M78R7WM1T4PR46WW1VA2YBWP
  - 01M78R81N38GZK7XBX3TJQ4346
order: 67
created: '2026-11-12T20:47:46.643Z'
updated: '2026-11-12T20:47:46.643Z'
---
Spec: [[spec-hub]] (H6, H16, H18, H19, Navigation). Mockup: `docs/plans/hub-layouts/proposal-b-chat-first.html` (collapsed wings).

Both Hub side columns collapse to a strip of about 56px.

## Scope
- **SpacesStrip component.** This is the one component the in-space strip reuses (next card), so build it standalone, not inside the Hub column. Top to bottom:
  1. Hub button. Inert or marked current while on the Hub.
  2. Pinned spaces in fixed `pinOrder` slots. Live ones show a status dot; the others are dimmed with no dot.
  3. A gap, then the unpinned live spaces in the order they were opened. (The H19 attention sort is P3. Keep the sort a single function so P3 swaps it.)
  - Tiles are a letter plus a `UChip` dot, and the current space is marked.
  - Hover or focus opens a `UPopover` (`mode="hover"`, open and close delays) that the pointer can move into. In P1 it shows the location, branch and last opened time. Click switches or opens the space.
  - The order is frozen while the pointer is over the strip or a tile has focus.
- **Right column** collapses to Vivi's glyph with a badge for unread feed items.
- Transparent background (canvas shows through) with no border of its own (H18).
- Collapse state per column persists across restarts.

## Done when
- Collapsing and expanding has no layout jump in the centre chat.
- Keyboard: Tab reaches each tile, focus opens the preview, Enter switches.
- Lint and typecheck pass.
