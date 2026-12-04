---
taskId: 01M8JR204ZB9RT4KX2M1CVXG0M
title: Planning prompt + squad-off planning kickoff (watched chat)
status: in-review
priority: medium
labels:
  - v1
  - planning
workstream: WS43
workstreamId: WS43-12
dependsOn:
  - 01M8JR1MY69P5Q8MYAZPGX1GKQ
order: 6
created: '2026-11-29T04:12:21.021Z'
updated: '2026-12-04T20:41:46.447Z'
---
Spec: [[spec-spec-to-ship]] §v1 B-lite, Squad off and Planning prompt (K6, K9, K10).

Write the planning prompt, and make Agent Planning work when the squad is off.

- The planning prompt, shared by squad jobs and chats:
  - Read the card, its `specRef` section or the workstream's spec, and related cards in the workstream.
  - Write one plan section that is small, concrete and cites files.
  - Propose cards with anchors, lanes and dependencies.
  - Call `kleron_plan_propose` exactly once. Never create cards directly.
  - For a card that points at a spec section or phase, cut cards for that section. Otherwise expand the idea (K6).
- Squad off (K9): moving a card into Agent Planning starts a normal chat kickoff on the card's agent and effort, with the planning prompt. The approval appears as the inline chat card (WS43-10).
- Squad on: Cid, or the routed Familiar, gets the same prompt as its job brief. WS43-6 does the routing.
- Mode tiering waits on the owner's modes matrix review (K31). Don't add a tier gate beyond the existing ones.
- Verify end to end: a rough card becomes an approved plan, then cards in To Do and Agent To Do, with the planning card in Done and chips in the spec. Use the headless harness, not just unit tests.
