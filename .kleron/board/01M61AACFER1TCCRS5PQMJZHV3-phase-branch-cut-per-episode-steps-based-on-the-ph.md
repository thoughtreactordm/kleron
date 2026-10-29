---
taskId: 01M61AACFER1TCCRS5PQMJZHV3
title: >-
  Phase branch: cut per episode, steps based on the phase tip, fast-forward
  merge when checks pass
status: in-review
priority: high
labels:
  - familiar
  - architecture
  - p2.4
workstream: WS31
workstreamId: WS31-42
dependsOn:
  - 01M61A9MJNQ3M9T7JKV64HCDSZ
  - 01M61A9Z6ERCXGMYHX9R9PP4N4
effort: high
order: 41
created: '2026-10-28T13:13:46.732Z'
updated: '2026-10-28T16:53:57.217Z'
---
**Goal:** Each card builds on the cards before it, with no human merging in between. Spec: [[spec-familiar-chains]] CH4, CH10, §4.1, §4.3.

### Scope
- **Episode start:**
  - Record the base as `{ branch, sha }`: the branch checked out in the main checkout, and its HEAD.
  - Cut `familiar/<workstream-tag lowercased>-<n>` from that sha, where `n` is the episode count for the ownership.
  - Run the checks baseline (checks card) on the base before the first step.
  - All git work goes through `worktree.ts` (add helpers there; don't call git from RunEngine directly).
- **Queuing a step:**
  - Set `recovery.base` to the current phase tip and `recovery.chain` to `{ chainId }`.
  - The existing admission path then cuts `wt/familiar-<taskid>` from the phase tip. No new admission code.
  - Move the card to in-progress, and bind it like an assigned card so the assignee chip shows.
- **When a step's run ends:**
  1. Require at least one commit on the card branch past the phase tip. Otherwise it is a failure (retry card).
  2. Run the checks and compare them with the baseline.
  3. **On pass:**
     - `git merge --ff-only` the card branch into the phase branch.
     - Record `mergedSha`, mark the step `merged`, move the card to in-review.
     - Delete the card branch and unbind it.
     - Hand back to the scheduler.
  4. **On fail:** mark the step `failed` with the clipped failures, for the retry card to pick up.
- **Dirty worktree:** if the run left uncommitted changes, treat it as a failure with "uncommitted changes" and keep them for the retry. Never commit on the agent's behalf.
- **Base drift:** detect it (base branch tip ≠ recorded sha) and record it on the chain for landing. Steps don't react to it (spec open question 2).
- Existing **Discard** on a chain step's run resets the card branch only, never the phase branch. Existing **Continue in chat** on a chain step takes the card out of the chain: the step is marked `skipped` with the reason "continued in chat", and the scheduler treats it as external.

### Verify
- Engine tests with a temp git repo:
  - three serial steps produce a linear phase branch of fast-forwards
  - a step with no commits fails
  - a dirty worktree fails without auto-commit
  - Discard and Continue in chat behave as described
  - drift is detected
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the current release's integration branch. Push, then In Review.
