---
taskId: 01M78R880BDFX52JZ6ZRK55BZR
title: 'Spike: renderer state for a backgrounded space, then plan P2'
status: in-review
priority: medium
labels:
  - p1
  - spike
workstream: WS35
workstreamId: WS35-5
order: 0
created: '2026-11-12T20:47:39.529Z'
updated: '2026-11-14T20:53:31.568Z'
---
Spec: [[spec-hub]] (H2, P2, open questions 1, 6 and 7).

Answer open question 1 with evidence before P2 cards are cut: when a space is not visible, do we keep its Dockview and Pinia stores mounted (instant return, more memory), or tear them down and rehydrate from main (simpler, slower return)?

**Starting point.** The Hub proof already keeps the *current* space mounted behind the Hub: `PanelHost` stays mounted (invisible, `inert`, scaled to 0.97), the Hub mounts only while home, and native views take a still frame or hide while `spaceVeiled`. That goes against the spec's proposed "rehydrate", and it's the shipped P1 behaviour. So the question narrows to several spaces: keep N grids mounted, keep only the visible one plus the last, or rehydrate the rest.

## Investigate
- Measure the one-space case as built: return-to-space time and renderer memory with the grid kept behind the Hub, against a cold remount of the same layout.
- What the renderer holds per project today that main doesn't: the Dockview layout, chat store convStates (WS20-10 LRU), terminals (xterm buffers vs node-pty scrollback), editor buffers with unsaved changes, preview and artifact native views.
- Memory with 3 to 5 spaces kept mounted (measure, don't estimate).
- What breaks if several are kept mounted: module-level singletons and stores that assume one project (the `chatStore` focused-projection trap is one), the single `PanelHost`, and native view bounds. Whether `spaceVeiled` generalises to "not the visible space".
- The main-side per-space map in `src/main/services/projectState.ts`: which services are module-level singletons that need to become per space (chat DB, watchers, dev servers, claims, LSP).
- Open questions 6 (cap / idle auto-suspend) and 7 (cross-instance claims): gather enough to recommend an answer.

## Output
- A "P2 findings" section in [[spec-hub]] with the recommendation and the measurements, and open question 1 updated to match.
- A proposed P2 card breakdown with dependencies, for the project owner to approve. Don't cut those cards.
