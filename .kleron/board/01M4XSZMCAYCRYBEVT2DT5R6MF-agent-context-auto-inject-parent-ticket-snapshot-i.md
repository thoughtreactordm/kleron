---
taskId: 01M4XSZMCAYCRYBEVT2DT5R6MF
title: 'Agent context: auto-inject parent ticket + snapshot in MCP tools'
status: backlog
priority: high
labels:
  - kanban
  - pm-linking
  - agents
  - 0.27.0
workstream: WS30
workstreamId: WS30-15
dependsOn:
  - 01M4XSYC0157149BTPXD2N75TZ
effort: medium
order: 170
created: '2026-10-14T18:14:52.040Z'
updated: '2026-10-14T18:14:52.040Z'
---
**Goal:** Agents working a microtask automatically see the ticket it belongs to. Spec: [[spec-kanban-upgrades]] decision D14, §8 flow 3.

### Scope
- Extend the existing card context builder (`src/renderer/src/utils/kanbanContextCard.ts` / `src/shared/contextCards.ts`). When the card's workstream has `external`, append a **Parent ticket** block: provider + key, title, status (name + category), URL, the body markdown (truncated to a sane cap, with a note pointing to `kleron_kanban_get_card` for the full body), and the checklist.
- Card start refreshes the snapshot first (bypassing the TTL, with a short timeout; on failure, use the cached snapshot with an "as of" note).
- `kleron_kanban_get_card` returns the full parent snapshot, including the body.
- One-line steer in the block: Kleron's link is read-only; to update the ticket, use the vendor MCP server if available.
- Card read view (from the read view card): a parent-ticket strip under the property row with key, title, status badge and an open-in-browser button.

### Verify
- Start a card in a bound workstream: the agent's first turn includes the parent ticket block.
- Offline start: the cached snapshot is used with an "as of" note and no error toast.
- Unit test for the context-builder output with and without `external`.
- `npm run lint && npm run typecheck && npm test`

### Lifecycle
0.27.0. Push → in-review.
