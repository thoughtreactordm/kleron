---
taskId: 01M61AC7G24J3YP53NHR8EK0GK
title: >-
  P2.4 acceptance: Familiar owns a fixture workstream and lands one PR, then
  owns WS31 filtered to p2.5
status: todo
priority: medium
labels:
  - familiar
  - verification
  - p2.4
workstream: WS31
workstreamId: WS31-47
dependsOn:
  - 01M61A949APWKCSX78V0F48BK4
  - 01M61A9MJNQ3M9T7JKV64HCDSZ
  - 01M61A9Z6ERCXGMYHX9R9PP4N4
  - 01M61AACFER1TCCRS5PQMJZHV3
  - 01M61AARFMBYP1JHXX6PMY20MZ
  - 01M61AB38406X9ZWAEX0TFXNK9
  - 01M61ABEBZD5J4KPZ7ZMBJP717
  - 01M61ABV25FQV35SVMSXQMV9Z0
effort: medium
order: 14
created: '2026-10-28T13:14:47.168Z'
updated: '2026-10-28T14:02:08.172Z'
---
**Goal:** Prove the chain end to end, then use it for real. Spec: [[spec-familiar-chains]].

### Scenario A: fixture
In a scratch project with `lint` and `typecheck` scripts, create workstream **FX** with four cards:

- **FX-1**, a small change.
- **FX-2**, which depends on FX-1. Its body asks for something that fails typecheck on the first try (for example "add a function returning `number` that the existing caller treats as `string`; fix the caller").
- **FX-3**, which depends on FX-2.
- **FX-4**, labelled `verification`.

Then:

1. Assign FX to Familiar with the run window `any`. The preview shows FX-1 → FX-2 → FX-3, with FX-4 marked human-only.
2. The checks baseline records the project's existing failures.
3. FX-1 merges into `familiar/fx-1`.
4. FX-2's first attempt adds a new typecheck failure. The retry gets the Previous attempt block and passes.
5. FX-3 merges. The phase branch history is a linear sequence of fast-forwards.
6. While FX-3 runs, add an **FX-5** with no dependencies. It is picked up after FX-3 (live pickup).
7. Landing writes a PR body with each card's handoff note and lists FX-4 for you. Approve the push and the PR, and one PR opens.
8. Every chain card is In Review, and none is Done. "Mark episode cards Done" works.
9. Add an **FX-6**. The chain waits with "merge or pull episode 1". Merge locally, and episode 2 starts on top of it.
10. **Park path:** force a card to fail twice. The chain parks with an inbox item. Skip is refused for a card with dependents. Retry with a note works.
11. **Budget:** set a chain cap of $0.01 on an API-billed mandate. The chain waits instead of failing.

### Scenario B: real
Assign **WS31** filtered to label `p2.5` to the kleron mandate (checks: `npm run lint`, `npm run typecheck`). Let the chain work WS31-28..37. WS31-38 shows as human-only. Review the one PR into the integration branch.

### Pass
Scenario A passes completely. Scenario B produces a reviewable PR, or parks with clear reasons. File any gaps as triage cards.

### Lifecycle / sign-off
Run in your dev instance. In Review once it passes.
