---
taskId: 01M61ABEBZD5J4KPZ7ZMBJP717
title: >-
  Chain landing: base merge, a PR body built with no model, a land run that asks
  to push and open the PR, next-episode gate
status: todo
priority: high
labels:
  - familiar
  - architecture
  - security
  - p2.4
workstream: WS31
workstreamId: WS31-45
dependsOn:
  - 01M61AB38406X9ZWAEX0TFXNK9
effort: high
order: 12
created: '2026-10-28T13:14:21.437Z'
updated: '2026-10-28T14:02:07.968Z'
---
**Goal:** A finished episode comes back to you as one PR, behind the usual approvals, and the next episode builds on it. Spec: [[spec-familiar-chains]] CH5, CH10, CH11, §4.6.

### Scope
- **Trigger:** the scheduler returns `land`. The chain enters `landing`.
- **Base merge:**
  - If the base branch moved since the episode started, merge it into the phase branch in the Familiar worktree.
  - On a conflict, abort the merge and park the chain with the conflicted files listed. Route this through the same "exhausted" hook as the retry card, so the coordinator card can resolve it later.
  - After a clean merge, take a fresh baseline on the new base and re-run the checks on the phase branch. A new failure parks the chain.
- **PR body, with no model:**
  - A title from the workstream name and episode number.
  - Each merged step: id, title, short sha and its handoff note.
  - Skipped steps with their reasons.
  - Human-only cards left for you, such as acceptance cards.
  - The check commands and their result.
- **Land run:**
  - A short run with trigger `goal` and no card, routed at the cheapest tier that fits (`taskClass: 'writing'`, or the router's mechanical class).
  - Its prompt tells it to ask with `kleron_familiar_request` (`why` = the prepared summary) to push the phase branch and open a PR into the base branch, using the prepared body.
  - The existing approvals and one-shot grants (D13) apply: one approval for the push, one for the PR. That is the only outward step in the whole chain.
  - The PR lands under the chain's own run, so the existing worktree actions (review diff, PR, terminal) work on it.
- **After the PR opens:**
  - Mark the episode `landed` with `landedAt`.
  - Offer **Mark episode cards Done** on the inbox and chain view. It is an owner action through the existing card IPC, never the agent's (`card-done` stays never).
- **Next-episode gate:**
  - While the ownership is active and the scheduler finds eligible cards, start the next episode only when the landed phase tip is an ancestor of the local base branch (`git merge-base --is-ancestor`).
  - Until then, the chain waits with "Merge or pull episode N into `<base>` to continue".

### Verify
- Engine tests with a temp repo: no drift lands directly; drift merges cleanly; a conflict parks; checks are re-run after the merge.
- PR-body snapshot test.
- The next episode waits until the ancestor check passes.
- Real run: the land run's push and PR wait for your approvals and succeed once you approve.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the current release's integration branch. Push, then In Review.
