---
taskId: 01M66WJ54NADD7875KZ6BQHXD1
title: >-
  Chains: drop episodes for landings named by their branch, a per-landing cap,
  and no run window
status: todo
priority: medium
labels:
  - familiar
  - ui
  - p2.8
workstream: WS31
workstreamId: WS31-64
dependsOn:
  - 01M66WHQ3DV7S84B04WV4CQ3K3
effort: high
order: 28
created: '2026-10-30T17:08:47.890Z'
updated: '2026-10-30T17:08:47.890Z'
---
Spec: [[spec-familiar-chains]] "Amendments (2026-10-30)". Decided at the 2026-10-30 direction review.

## Why
- **Episodes confuse.** The UI counts episodes per *ownership* (`RunEngine.ts` `episodeNumber`, `familiarFormat.ts`: `episodes.length - indexOf(chain)`), while the phase branch counts per *workstream + project* (`familiar/<ws>-<n>`, highest existing + 1). After a Release and re-Assign, the UI showed "Episode 1" on `familiar/ws31-2`. The renderer also counts only the newest 100 chains. The owner doesn't want the concept at all.
- **The cap is mislabelled.** `ownership.capUsd` is compared with one chain's spend (`chainSpend(chain)`), but the message says "This workstream's … budget is spent".
- **The run window is unwanted.** `ChainRunWindow` (`any | working-hours | outside-working-hours`) is removed; chains run whenever eligible.

## Change
- **Landings, not episodes.** Keep the internal lifecycle untouched (the chain row, phase branch, baseline, landing, the next-landing gate CH11, handoff notes, coordinator cap). Remove the word and the number everywhere it is user-facing, and identify a chain's landing by its **branch**:
  - UI: `FamiliarChains.vue`, `FamiliarRuns.vue`, `FamiliarFeedCard.vue`, `FamiliarTellBar.vue`, `familiarVoice.ts`, `familiarFormat.ts` (drop the counter), `KanbanWorkstreamDetail.vue`, `FamiliarInbox.vue`, `useFamiliarActions.ts` ("Mark episode Done" → "Mark landed cards Done"), `stores/familiar.ts`.
  - Main: `chainLand.ts` (PR title `<tag>: <branch>` or the workstream name plus the card range, body and summary without an ordinal), `cards.ts`, `chainBrief.ts`, `supervisor.ts` snapshot, `prompt.ts` land prompt, `RunEngine.ts` `waitReason` ("Merge or pull familiar/ws31-2 …"), `InboxItem.episode` and the chain card field (replace with `branch`).
  - Settings label in `shared/settings/metadata.ts` that says "per Episode".
  - Internal identifiers may keep `chain`/`landing` names; rename `episode*` identifiers to `landing*` where they are touched.
- **Cap per landing.** Keep the behaviour, fix the wording: "This workstream may spend up to $X per landing (PR)". Form label and the hold message both say so.
- **Remove the run window.** Drop `ChainRunWindow`, `runWindowHold` (`chainSelect.ts`), the `ownerships.run_window` column (migration), the Assign form control, and the ownership field. Chains are held only by caps, quota, quiet periods of the access, and pauses.
- **Docs.** Update [[spec-familiar-chains]] text to match (the amendments section already records the decision).

## Acceptance
- No "episode" or "Episode N" anywhere in the UI, feed, brief, notices or PR text. Each landing shows its branch.
- Releasing and re-assigning a workstream, then landing, shows the branch the landing actually used.
- The cap message names "per landing".
- The Assign workstream form has no run window, and an existing ownership with `working-hours` runs at any time after migration.
- Lint, typecheck and tests (`runEngine`, `chainLand`, `cards`, `chainBrief`) pass.
