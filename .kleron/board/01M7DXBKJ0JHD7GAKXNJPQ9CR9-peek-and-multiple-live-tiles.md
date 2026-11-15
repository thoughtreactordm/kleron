---
taskId: 01M7DXBKJ0JHD7GAKXNJPQ9CR9
title: Peek and multiple live tiles
status: in-progress
priority: medium
labels:
  - p2
workstream: WS35
workstreamId: WS35-17
dependsOn:
  - 01M7DXACSVNAFSAXHPC31YGZ52
  - 01M7DXB8XZGBR98476R0RGYKHC
order: 0
created: '2026-11-14T20:53:04.702Z'
updated: '2026-11-15T01:01:39.784Z'
---
Spec: [[spec-hub]] (H5, H7, H16, H17; P2, card P2-i).

## Scope
- **The peek** on real per-space data: agents and current step, pending approval, dev servers, board counts, plus Open, Suspend and Close. It appears in the Hub's right column (selecting a space card) and in the strip's hover popover (reuse `SpacePeek` and its `useTabJoin` join).
- **Multiple live tiles** in the strip and multiple live cards in the Hub, each with its status dot (`running`, `idle`, `needs-you`).
- **Back to last space** with several live spaces, in the palette, the shortcut and the Spaces menu. The Spaces menu's Open list shows the other live spaces, with the current one checked. The macOS native menu is rebuilt when the set of live spaces changes.

## Done when
- With three live spaces, the strip shows three live tiles. Hovering one shows its real peek, and its actions work.
- Back to last space toggles between the two most recent spaces.
