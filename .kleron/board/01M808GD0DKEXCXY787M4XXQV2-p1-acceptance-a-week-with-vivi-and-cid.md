---
taskId: 01M808GD0DKEXCXY787M4XXQV2
title: 'P1 acceptance: a week with Vivi and Cid'
status: in-progress
priority: medium
labels:
  - familiar
  - squad
  - p1
  - acceptance
workstream: WS37
workstreamId: WS37-16
dependsOn:
  - 01M808FYA3TV50SNCFJHVM5BZR
  - 01M808E0V29V5QYS8EBEQY14H8
  - 01M808E676Y3WRAAEWREX3AF9N
  - 01M808DE4FDFYSHJGHHBNR3NZK
  - 01M808ETATJXD1WE73T570QMH3
  - 01M808FE50TXPBF6CTFHQS1B10
effort: medium
order: 1
created: '2026-11-21T23:54:15.947Z'
updated: '2026-11-29T04:17:09.595Z'
---
[[spec-familiar-squad]] §12 P1. Human-verified in the dev instance from the main checkout.

## Scenario
1. A fresh profile meets the squad in onboarding and switches Vivi and Cid on.
2. You drop three cards into **Agent To Do**: one code, one PM, one ambiguous.
   - The code card routes to Vivi and the PM card to Cid, each with a reason on the card.
   - The ambiguous card raises one routing ask.
3. Vivi works its card unattended in `vivi/<ws>-<n>-<slug>`:
   - it tries `gh pr comment`, gets a hand-back, and files a `post` ask;
   - it opens a PR, and the card moves to In Review;
   - your merge moves it to Done.
4. Vivi files a PM hand-off card that routes to Cid with provenance. A second-level hand-off becomes an ask.
5. A push to main, a force push and a write to `~/.kleron/familiars/` from a job are all refused.
6. Pause the squad mid-job: the job parks and the strip shows the resume button. Resume, and the job picks back up.
7. Take over a running job and carry on in it as your own chat.
8. Force a job to fail three times: it goes stuck with its three ways out.
9. Talk to Vivi through the tile's click popover and to `@cid` from the Hub chat. A steer from the thread reaches a running job.
10. Raise `squad.maxConcurrent` to 3, and three jobs run.

## Done when
- Every step passes.
- Any findings are filed as cards on WS37.
