---
taskId: 01M61ACYYSHH193FAVAZ25CZQE
title: >-
  Chain feed and steering hooks: a living chain card in the Summary feed and
  @chain in Tell Familiar…
status: in-review
priority: low
labels:
  - familiar
  - ui
  - p2.6
workstream: WS31
workstreamId: WS31-49
dependsOn:
  - 01M61ABV25FQV35SVMSXQMV9Z0
  - 01M5ZS5CVMFMSD2TYDGSYD2CAF
  - 01M5ZS60FZBNJYRWBZ1T2TXT5C
  - 01M5ZS7PBHT95HCVYYDBTR8CC6
effort: medium
order: 194
created: '2026-10-28T13:15:11.190Z'
updated: '2026-10-29T01:48:30.212Z'
---
**Goal:** Chains show up where the rest of Familiar's story lives, and you can steer them in words. Spec: [[spec-familiar-chains]] §4.8. Builds on [[spec-familiar-summary]] (WS31-29, 31 and 37).

### Scope
- **Card model:**
  - Add a `chain` `FamiliarCardKind`, with one living card per episode, upserted by `chainId`.
  - Its updates come from the host: a step merged, a retry, a park, a coordinator decision, landing. Each update is a single line with no model call, plus the step's handoff note when one exists.
  - Step run cards nest under the chain card, the same way action cards nest under run cards.
- **Feed UI:** the chain card shows progress (merged / total, the current step), the wait or park reason, spend, and Pause / Resume / Stop.
  - Park actions (Retry, Skip, Continue in chat, Stop) move from the retry card's inbox item onto the chain card.
  - The land approval nests under it.
- **Steering:** WS31-37's `@` suggestions gain `@chain`. The supervisor gets chain tools:
  - pause, resume and stop
  - skip, with the same dependent rule
  - **reprioritize**, which sets card priorities through `pm-write` so the scheduler's order changes
  - adding a rescope note
  - Releasing ownership stays a button, not a steering tool. Releasing ownership is too far-reaching to trigger from a prompt.

### Verify
- One chain card per episode updates as steps merge. The park actions work from the card.
- "@chain skip WS31-33, it's covered by 32" skips it, or is refused when it has dependents.
- `npm run lint && npm run typecheck`. GUI check in your dev instance.

### Lifecycle / sign-off
PR into the current release's integration branch. Push, then In Review.
