---
taskId: 01KTS46400KEA2CP5YD471WHJ5
title: C1 — Kanban schema + service v1→v2 migration & triage round-trip
status: in-review
priority: high
labels:
  - phase-c
  - backend
  - openai
  - foundation
order: 0
created: '2026-06-10T19:17:26.863Z'
updated: '2026-06-11T00:27:25.719Z'
agent: openai/gpt-5.4
effort: high
branch: 0.9/c-kanban-panel
dependsOn: []
blocks:
  - C2
  - C3
  - C4
  - D1
---
**Agent:** OpenAI `gpt-5.4` (effort: high) — deterministic backend logic with exhaustive unit tests; isolated file set.

**Goal:** Lay the data-model foundation for the Kanban Panel: bump the board to 6 columns / version 2, add triage support, and make `KanbanService` migrate v1 boards in place without clobbering custom columns. This is the keystone card — everything else in Phase C/D builds on these types.

### Scope (touch ONLY these files)
- `src/shared/kanban.ts`
- `src/main/services/KanbanService.ts`
- `src/main/services/KanbanService.test.ts`

> Do **not** touch `KleronMcpService.ts` (that is C2), the renderer, or settings — keeping this card to the shared contract + service avoids merge collisions with C2/C3/C4.

### Spec
**`src/shared/kanban.ts`:**
- `DEFAULT_KANBAN_COLUMNS` → 6 columns in this order: `backlog, blocked, todo, in-progress, in-review, done` (carry sensible `title`s; `order` 0–5).
- Bump `KANBAN_BOARD_VERSION` → `2`.
- Add `triageKind?: 'bug' | 'suggestion' | 'human-verify'` to `KanbanCard`, `KanbanCardCreate`, `KanbanCardUpdate`.
- Export `TRIAGE_STATUS = 'triage'` constant.
- Export `KANBAN_CARD_MIME = 'application/x-kleron-kanban-card'` and a drag-payload type `{ taskId: string; fromStatus: string }`.

**`src/main/services/KanbanService.ts`:**
- `readBoard()` migration v1→v2: if `board.version < 2`, insert `blocked` and `in-review` **only when absent**. Splice `blocked` immediately before the existing `todo` anchor; splice `in-review` immediately before the existing `done` anchor. If an anchor is missing, fall back to inserting before `done` (or appending). Re-number `order` to be contiguous after splicing. **Never reorder or remove columns the user already customized.** Idempotent (running twice is a no-op). Atomic write-back of the upgraded `board.json` (reuse existing `atomicWrite`).
- `triageKind` frontmatter round-trips through `serializeCard`/parse — **omit the key entirely when `undefined`**. Add `triageKind` to `KNOWN_FRONTMATTER_KEYS` and emit it after `labels` (before `order`) for stable diffs.
- `assertColumn` (or equivalent status validation) must accept `TRIAGE_STATUS` as a valid status even though `triage` is not a board column.

**`KanbanService.test.ts`** — extend with:
- Migration on a **default** v1 board → exactly the 6 canonical columns in canonical order.
- Migration on a **customized** v1 board (e.g. a user-added `'icebox'` column, renamed `todo`) → `blocked`/`in-review` spliced at anchors, custom columns preserved, order contiguous.
- Idempotency: migrating an already-v2 board changes nothing.
- Triage round-trip: create card with `status:'triage'` + `triageKind:'bug'` → serialize → re-read → fields intact; a card without `triageKind` emits no such key.

### Verify
- `npm run lint && npm run typecheck`
- `npm test -- KanbanService` (all new + existing tests pass)
- Cards already on disk (these spec cards) still parse — they live at v1 and must survive the migration unchanged in content.

### Lifecycle / sign-off
Work on branch `0.9/c-kanban-panel`. When tests green + lint/typecheck clean and work pushed, move this card to **in-review** via MCP (`humanInstructed` NOT required for in-review). Do not self-move to `done` — Kleron marks done on verified worktree merge. See [[orchestration]] and the design doc `docs/pkm/design.md` (Phase C) for full context.
