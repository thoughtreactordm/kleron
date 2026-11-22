---
taskId: 01M808E0V29V5QYS8EBEQY14H8
title: 'Card lifecycle: PR to In Review, merge to Done, stuck after three tries'
status: in-review
priority: high
labels:
  - familiar
  - squad
  - p1
  - kanban
workstream: WS37
workstreamId: WS37-6
dependsOn:
  - 01M808D7KKKS2MZSVYCGGMFRN5
  - 01M808DWBA81BHC25XEXK10654
effort: medium
order: 4
created: '2026-11-21T23:52:57.952Z'
updated: '2026-11-22T03:16:57.562Z'
---
[[spec-familiar-squad]] §3, §4 (R27, R30, U17).

## Do
- **PR:** when a card job's PR opens, move the card to **In Review**, keeping the avatar chip and the PR number.
- **Merge:** when you merge (picked up by the existing GitHub poll), move the card to **Done**.
- **Stuck:** after `squad.maxTries` (3) failed tries:
  - the job stops as **stuck**;
  - the card returns to Agent To Do with a note;
  - a `stuck` ask lands in Needs you.

  Its three ways out are Give a hint and retry, Take over (from the job chat card) and Move to To Do.
- Non-card jobs never touch the board (R30).

## Done when
- In an end-to-end run, a Familiar's card goes Agent To Do → In Progress → In Review → (your merge) → Done.
- A forced failure goes stuck after three tries, with the card back in Agent To Do and an ask raised.
