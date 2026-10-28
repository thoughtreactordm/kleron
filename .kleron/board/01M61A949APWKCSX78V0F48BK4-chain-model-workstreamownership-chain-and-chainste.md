---
taskId: 01M61A949APWKCSX78V0F48BK4
title: >-
  Chain model: WorkstreamOwnership, Chain and ChainStep types, tables, IPC,
  Assign and Release in main
status: in-review
priority: high
labels:
  - familiar
  - architecture
  - p2.4
workstream: WS31
workstreamId: WS31-39
effort: high
order: 38
created: '2026-10-28T13:13:05.575Z'
updated: '2026-10-28T14:18:44.437Z'
---
**Goal:** Land the data shapes for Familiar owning a workstream before any scheduling logic. Spec: [[spec-familiar-chains]] CH1, CH10, CH11, §4.1, §5.

### Scope
- **Shared types** (`src/shared/familiar/types.ts`), as drafted in §5:
  - `WorkstreamOwnership`, `Chain`, `ChainStep`, `ChainStatus`, `ChainRunWindow` and `CheckBaseline`.
  - `RecoveryRecord.chain?: { chainId }`.
  - `FamiliarNote` gains `chainId?`, `taskId?` and `handoff?`.
  - `Mandate` gains `checks: string[]` and `humanLabels?: string[]`. Only the types go in here; the form is the checks card.
- **Store** (`src/main/familiar/store.ts` plus `sql/`):
  - `ownerships` and `chains` tables. Steps are stored as JSON on the chain row unless review prefers a table.
  - The `notes` table gains nullable `chain_id`, `task_id` and `handoff` columns, through a migration. The existing per-mandate notes behave as before.
  - CRUD: create and release an ownership, create a chain (episode), update a chain or a step, list chains by ownership and status.
  - Releasing a mandate's ownership, or deleting the mandate, cascades like the existing tables do.
- **RunEngine surface (stubs only):**
  - `ownWorkstream(input)` validates that the mandate is an active project mandate, the workstream exists, and no other active ownership holds the same workstream in that project. It then stores the ownership.
  - `releaseWorkstream(id)` marks it released and stops any running chain at its next step boundary.
  - The scheduler card fills in the behavior. Here, Assign stores the ownership and notifies.
- **IPC and preload:** `familiar:ownerships:list | own | release` and `familiar:chains:list`, plus a `chains` topic on `familiar:changed`. Add the renderer store accessors.

### Verify
- Unit tests in `src/main/familiar/__tests__`:
  - the ownership validation rules
  - the notes migration keeps existing rows and their prompt behavior
  - the release and delete cascades
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the current release's integration branch. Push, then In Review.
