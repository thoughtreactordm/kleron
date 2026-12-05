---
taskId: 01M92GRSMN6JS8MPS9GHSYZZK9
title: Card & workstream Phase 1 metadata + MCP
status: in-review
priority: high
labels:
  - phase-1
  - data
workstream: WS50
workstreamId: WS50-1
order: 2
created: '2026-12-05T07:12:50.323Z'
updated: '2026-12-05T07:27:35.016Z'
---
Spec: [[spec-kanban-v2]] §4.2 (V8, V10).

Add the Phase 1 card and workstream metadata fields and expose them across persistence and MCP so UI, kickoff, and local-board cards build on a single stable contract. (`blocked` and `blockedReason` already landed in Phase 0.)

## Scope

- **Shared types (`src/shared/kanban.ts`)**:
  - Add optional fields to `KanbanCard`, `KanbanCardCreate`, and `KanbanCardUpdate`:
    - `wave?: string` — optional wave / phase tag within a workstream (e.g. `"Wave 1"`, `"Backend"`)
    - `repo?: string` — workspace folder name/id this card targets in a multi-repo workspace (V10)
    - `branch?: string` — git branch associated with this card
    - `prUrl?: string` — pull request URL associated with this card
    - `ticketKey?: string` — optional external sub-task key (e.g. `"PROJ-124"`)
  - Add optional `ticketKey?: string` to `Workstream`, `WorkstreamCreate`, and `WorkstreamUpdate` so manual-first external Story keys work ahead of Phase 2's `WorkstreamTicketBinding` (V5, V8).
- **Persistence (`src/main/services/KanbanService.ts`, `src/main/services/WorkstreamService.ts`)**:
  - Register the 5 new keys in `KNOWN_FRONTMATTER_KEYS` and round-trip them cleanly (omitting empty strings on write; clearing when `""` is passed on update; preserving foreign keys in `card.extra`).
  - Persist `ticketKey` in `.kleron/workstreams.json` via `WorkstreamService` (empty string clears it).
- **MCP tools (`src/main/kleron-tools/kanban.ts`)**:
  - Extend `kleron_kanban_create_card` and `kleron_kanban_update_card` schemas to accept `wave`, `repo`, `branch`, `prUrl`, `ticketKey` (empty string clears on update), and include them in `kanbanCardSummary` / `get_card` / `list_cards`.
  - Extend `kleron_workstream_create`, `kleron_workstream_update`, and `kleron_workstream_list` to accept and return `ticketKey`.
- **Tests**:
  - Frontmatter round-trip + clear-on-empty tests in `src/main/services/KanbanService.test.ts`.
  - Workstream `ticketKey` round-trip test in `WorkstreamService` tests.
  - MCP tool schema & summary tests for the new fields.

## Done when

All 5 card fields and `Workstream.ticketKey` round-trip cleanly through `KanbanService`, `WorkstreamService`, and MCP tools without clobbering `card.extra`. `npm run lint && npm run typecheck && npm run test:run` pass.

**Sequencing:** Lands first; WS50-2, WS50-3, and WS50-4 depend on this card. Branch: `ws50/phase-1-metadata` off `0-29-0/integration`.
