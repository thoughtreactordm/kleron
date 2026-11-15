---
taskId: 01M7DXB8XZGBR98476R0RGYKHC
title: Suspend and Close for spaces
status: in-progress
priority: high
labels:
  - p2
workstream: WS35
workstreamId: WS35-15
dependsOn:
  - 01M7DXA6YPKNA1A7WED5S9NRKT
  - 01M7DXACSVNAFSAXHPC31YGZ52
order: 0
created: '2026-11-14T20:52:53.821Z'
updated: '2026-11-15T00:14:29.698Z'
---
Spec: [[spec-hub]] (H2, H24, H25, H29; P2 findings, card P2-g).

A space ends only on an explicit Suspend or Close (H2). An idle space stays live until closed (H29).

## Scope
- **Both** stop agent turns, terminals, dev servers, watchers and language servers, release the claim, and drop the space's renderer state and grid.
- **Suspend** keeps the tile in the strip, dimmed, for a one-click resume, which reopens it like a relaunch (H26).
- **Close** drops the space to the Hub's Inactive list.
- **Busy-space dialog (H25):** one dialog lists what is running (agent turns, dev servers) and what is unsaved, with Save all. Confirming interrupts the turns and stops the processes. Reuse the unsaved-editors gate (`useUnsavedEditorsGate`, merged in 147baec6) for the unsaved part, rather than a second prompt.
- Entry points: the peek's actions, the Spaces menu, the palette (Suspend space, Close space), and a shortcut if the shortcut audit allows one (standing policy).

## Done when
- Suspending a space with a running turn asks first, then leaves no processes behind for it, and its claim is released.
- A suspended tile resumes on click. A closed space shows in Inactive.
