---
taskId: 01M5ZS5CVMFMSD2TYDGSYD2CAF
title: >-
  Summary card model: FamiliarCard types, familiar_cards table, IPC, and
  inbox-to-card mapping
status: in-review
priority: high
labels:
  - familiar
  - architecture
  - p2.5
workstream: WS31
workstreamId: WS31-29
effort: high
order: 174
created: '2026-10-27T22:54:43.058Z'
updated: '2026-10-28T22:36:43.608Z'
---
**Goal:** Land the data shapes the Summary feed is built on, before any feed UI. Spec: [[spec-familiar-summary]] S4, S5, S7, §4.3, §5.

### Scope
- **Shared types** (`src/shared/familiar/types.ts`), as drafted in §5:
  - `FamiliarCard`, `FamiliarCardKind`, `FamiliarCardAuthor`, `FamiliarCardUpdate`, `FamiliarProposal` and `RunOverrides`.
  - The `steer` and part-compatible `activity` `RunEvent` variants. Add them as types only; WS31 activity-tap and steering cards fill them.
  - `Run.trigger` gains `'steer'`.
- **Store** (`src/main/familiar/store.ts` plus `sql/`):
  - A `familiar_cards` table. `updates` is stored as JSON, newest last.
  - Upsert a run's card by `runId` (one living card per run, S5).
  - List cards for the feed, and mark a card read.
- **Mapping in main:** derive cards for today's inbox items, so the feed has one source:
  - a run that is running or queued becomes its run card
  - an `approval` becomes an `action` card linked to its run card by `runId` and `approvalId`
  - a stopped run becomes its run card in a stopped state, keeping today's `InboxAction`s
  - a `catch-up` becomes a card
  - a `brief` becomes the `digest` card, pinned until `readAt`
  - The host writes an initial `FamiliarCardUpdate` (`author: 'host'`) from what it knows: goal, state, stop reason.
- **IPC and preload:** `familiar:cards:list` and `familiar:cards:markRead`, plus a `cards` topic on `familiar:changed`. Add it to the renderer store.
- Leave `FamiliarInbox.vue` untouched. WS31 feed UI replaces it.

### Verify
- Unit tests in `src/main/familiar/__tests__`:
  - one card per run across state changes
  - an approval nests under its run
  - the brief stays pinned until marked read
  - the mapping covers every `InboxItem` kind
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the P2.5 release's integration branch. Push, then In Review.
