---
taskId: 01M78R880BDFX52JZ6ZRK55BZR
title: 'Spike: renderer state for a backgrounded space, then plan P2'
status: todo
priority: medium
labels:
  - p1
  - spike
workstream: WS35
workstreamId: WS35-5
order: 66
created: '2026-11-12T20:47:39.529Z'
updated: '2026-11-12T20:47:39.529Z'
---
Spec: [[spec-hub]] (H2, P2, open questions 1, 6 and 7).

Answer open question 1 with evidence before P2 cards are cut: when a space is not visible, do we keep its Dockview and Pinia stores mounted (instant return, more memory), or tear them down and rehydrate from main (simpler, slower return)? The spec currently proposes rehydrate.

## Investigate
- What the renderer holds per project today that main doesn't: the Dockview layout, chat store convStates (WS20-10 LRU), terminals (xterm buffers vs node-pty scrollback), editor buffers with unsaved changes, preview and artifact native views.
- The cost of each approach. Measure, don't estimate: return-to-space time with a realistic layout, and renderer memory with 3 to 5 spaces kept mounted.
- What breaks if it's kept mounted: module-level singletons and stores that assume one project (the `chatStore` focused-projection trap is one), and native view bounds.
- The main-side per-space map in `src/main/services/projectState.ts`: which services are module-level singletons that need to become per space (chat DB, watchers, dev servers, claims, LSP).
- Open questions 6 (cap / idle auto-suspend) and 7 (cross-instance claims): gather enough to recommend an answer.

## Output
- A "P2 findings" section in [[spec-hub]] with the recommendation and the measurements.
- A proposed P2 card breakdown with dependencies, for Mikku to approve. Don't cut those cards.
