---
taskId: 01M61ACPCWKZDP18VYZHZ92Y0Q
title: >-
  Chain coordinator: a bounded turn on second failures and landing conflicts,
  with retry, skip, rescope, resolve and park tools
status: in-review
priority: medium
labels:
  - familiar
  - architecture
  - security
  - p2.6
workstream: WS31
workstreamId: WS31-48
dependsOn:
  - 01M61AB38406X9ZWAEX0TFXNK9
  - 01M61ABEBZD5J4KPZ7ZMBJP717
  - 01M5ZS75KEPPSB358PHFZEQ4GM
effort: high
order: 193
created: '2026-10-28T13:15:02.425Z'
updated: '2026-10-29T01:31:22.796Z'
---
**Goal:** Fewer parks. A short, fresh judgment turn handles the cases the host can't, and spends tokens only on exceptions. Spec: [[spec-familiar-chains]] CH7, §4.7. Builds on the supervisor turn (WS31-35, [[spec-familiar-summary]] S9, S12).

### Scope
- **Trigger:** the retry card's "retries exhausted" hook, and the landing card's conflict or failed-recheck hook. When `familiar.chain.maxCoordinatorTurns` (default 3 per episode) has room, a coordinator turn runs instead of parking. Otherwise, park as today.
- **Turn:**
  - The WS31-35 supervisor run with trigger `steer` and source `chain`, on the mandate's default agent (S9).
  - Its prompt is a compact snapshot: the chain's step lines, the failed step's failure (clipped), the card body, the dependents still pending, and the last 3 handoffs. Specs by name only.
- **Tools** (chain-scoped and `auto`, like the supervisor's):
  - `kleron_familiar_chain_retry { taskId, guidance }`: one more attempt with `guidance` in the Previous attempt block.
  - `kleron_familiar_chain_skip { taskId, reason }`: refused while a chain dependent remains.
  - `kleron_familiar_chain_rescope { taskId, note }`: appends a `## Chain note` section to the card body (`pm-write`), then retries.
  - `kleron_familiar_chain_resolve`: for landing conflicts only. The coordinator works in the Familiar worktree on the phase branch to resolve and commit the merge. The host then re-runs the checks; a failure counts as another exception.
  - `kleron_familiar_chain_park { reason }`.
- **Bounds:**
  - One coordinator turn per exception.
  - A turn that ends without calling a tool parks the chain.
  - The coordinator can't push, open PRs, create grants, approve approvals or loosen policy (S12). Enforce this in its run policy.
- **Record:** a coordinator line on the chain view, a run event and an audit line. If the feed card exists (the feed-hooks card), its decision appears there.

### Verify
- Engine tests: each tool; the turn budget; a turn with no tool parks; resolve followed by a failing recheck counts again; a push attempt is denied.
- A real run: a forced double failure gets re-scoped and passes.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the current release's integration branch. Push, then In Review.
