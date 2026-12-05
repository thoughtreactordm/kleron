---
taskId: 01M92GSPFZH5GKSH1V8XJY9MMV
title: 'Card metadata UI & Streams view columns (Wave, Repo, PR, Ticket)'
status: in-review
priority: medium
labels:
  - phase-1
  - ui
workstream: WS50
workstreamId: WS50-3
dependsOn:
  - 01M92GRSMN6JS8MPS9GHSYZZK9
order: 3
created: '2026-12-05T07:13:19.869Z'
updated: '2026-12-05T08:11:04.231Z'
---
Spec: [[spec-kanban-v2]] §4.2 (V5, V8, V10) and §9 Experience Modes.

Surface the Phase 1 card and workstream metadata (`wave`, `repo`, `branch`, `prUrl`, `ticketKey`) across the board cards, side-panel read/edit views, workstream forms, and Streams view tables using Nuxt UI primitives.

## Scope

- **Board card (`src/renderer/src/components/panels/kanban/KanbanCard.vue`)**:
  - Clickable PR pill (e.g. `#412` parsed from `card.prUrl`, or PR icon + short label for non-GitHub URLs) that opens `card.prUrl` externally via `window.api.openExternal` (with `@click.stop` so it doesn't open the card drawer; report failures via `notifyError`).
  - `repo` badge shown **only when `useWorkspaceStore().isMultiRoot` is true** (Advanced multi-folder workspaces per §9) and `card.repo` is set.
  - Compact `ticketKey` / `wave` display integrated cleanly into the existing card metadata layout (respecting `compact` / `comfortable` / `detailed` densities without reintroducing stacked badge clutter).
- **Card read & edit views (`KanbanCardView.vue`, `KanbanCardEditor.vue`)**:
  - Read view (`KanbanCardView.vue`): display `wave`, `repo` (only when `isMultiRoot` or already set on the card), `branch` (monospace pill), clickable `prUrl`, and `ticketKey` with quick-edit consistency.
  - Edit view (`KanbanCardEditor.vue`): form inputs for `wave`, `ticketKey`, `branch`, `prUrl` (validated `http:`/`https:` URL), and a `repo` selector (`USelectMenu` populated from `useWorkspaceStore().folders`, shown only when `isMultiRoot` or when `card.repo` is already populated).
- **Workstream UI (`KanbanWorkstreamForm.vue`, `KanbanWorkstreamDetail.vue`, `KanbanWorkstreamList.vue`)**:
  - Add optional `ticketKey` input (e.g. placeholder `PROJ-123`) in `KanbanWorkstreamForm.vue` and display the `ticketKey` badge alongside the workstream tag in `KanbanWorkstreamDetail.vue` / `KanbanWorkstreamList.vue`.
- **Streams view (`src/renderer/src/components/panels/kanban/KanbanStreamsView.vue`)**:
  - Add optional `Wave`, `Repo`, and `PR` columns to `tableColumns` and the `Columns` visibility menu (persisted via existing `workstreams.streamsColumns`).
  - Default `Repo` column hidden on single-root workspaces (`!isMultiRoot`); PR column renders a clickable `#412` pill; Wave column supports sorting/grouping clarity.
- **Filter search (`src/renderer/src/stores/kanban.ts`)**:
  - Extend free-text board filtering (`KanbanBoardFilter.text`) to match `wave`, `repo`, `branch`, and `ticketKey`.
- **Tests**:
  - Unit tests for PR pill label extraction (GitHub `/pull/412`, GitLab `/-/merge_requests/42`, Bitbucket `/pull-requests/9`, generic URL fallback) and board text filter matching the new fields.

## Done when

Board cards show clickable PR pills and multi-root-only `repo` badges; side panel reads and edits all 5 card fields plus `Workstream.ticketKey`; Streams view offers toggleable `Wave`, `Repo`, and `PR` columns; filter matches the new fields; `npm run lint && npm run typecheck && npm run test:run` pass.

**Sequencing:** After WS50-1. Parallel with WS50-2 and WS50-4 (note small touchpoint in `KanbanCardView.vue` shared with WS50-4). Branch: `ws50/card-metadata-ui` off `0-29-0/integration`.
