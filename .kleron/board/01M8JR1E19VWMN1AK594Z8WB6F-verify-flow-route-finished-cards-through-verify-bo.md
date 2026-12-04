---
taskId: 01M8JR1E19VWMN1AK594Z8WB6F
title: >-
  Verify flow: route finished cards through Verify, bounce with digest, stuck
  after 3
status: in-review
priority: high
labels:
  - v1
  - local-ci
  - squad
workstream: WS43
workstreamId: WS43-9
dependsOn:
  - 01M8JR10XGBK4EVPG5K9K0636E
  - 01M8JR0BXHFEX45998Z0K82P5A
order: 3
created: '2026-11-29T04:12:02.471Z'
updated: '2026-12-04T17:22:11.048Z'
---
Spec: [[spec-spec-to-ship]] §v1 F, Verify flow (K42, K46, K48, K49).

Make finished work pass the project's checks before it reaches In Review.

- With a checks.json present, `kleron_task_in_review` moves the bound card to `verify`, not In Review, and starts a `verify` run on the card's worktree (or checkout, K46). Without checks.json, today's behaviour is unchanged.
- Squad jobs: a job's PR or finish routes its card through Verify the same way (`SquadRouting`, WS37-6 edge-triggered moves). On fail, the job gets the digest as its next brief.
- Chat-run cards: on fail, send the digest into that chat as a follow-up turn ("Checks failed: …, fix and finish again") and move the card back to In Progress (K48). The owner can interrupt.
- Pass moves the card to In Review. Dragging a card into Verify also starts a run.
- 3 failures in a row: a `stuck` ask for squad cards (Give a hint and retry, Take over, Move to To Do), and the same choices as a chat card for chat runs. Stop auto-sending (K49).
- Releasing the chat checkout still happens when the card reaches In Review, not on entering Verify.
