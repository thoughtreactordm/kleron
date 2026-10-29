---
taskId: 01M64RTCXCCWAGHTW2Q6BBWJAS
title: >-
  P2.7 acceptance: two live directives, a filed and threaded request with rich
  results, a hand-off from chat
status: todo
priority: medium
labels:
  - familiar
  - verification
  - p2.7
workstream: WS31
workstreamId: WS31-62
dependsOn:
  - 01M64RQJQNSJY8HNSZTD37X760
  - 01M64RRDHTA3V8ZQ6TQ3Z6XREX
  - 01M64RQS92J7DV458R3SCZAM5V
  - 01M64RR0J1G1X48ASN16KW1KQJ
  - 01M64RRNHX2KJ0RPNVGAK41PFF
  - 01M64RS7WE8YYH5G3QWV0CCW82
  - 01M64RSGGZZGCJZBYRZSBCQ0ZV
  - 01M64RSPKR8AGDZ80BCDGCH1PC
  - 01M64RT0MFQFRN9FXP659Z25NC
  - 01M64RRV2NGRF93J3DNFDAEET3
effort: medium
order: 26
created: '2026-10-29T21:24:54.825Z'
updated: '2026-10-29T21:24:54.825Z'
---
Spec: [[spec-familiar-sidekick]]. This is run by hand in the owner's dev instance (Kleron UI can't be driven by preview tools).

## Scenario
1. **Directives.** On one project, with an approved project access, add directives **Research** (purpose: research and write-ups; routing floor `standard`) and **Card triage** (match: label `triage`; tiers tightened to read + kanban), alongside **Sidekick**. All three are live.
2. **Ask, filed by the supervisor.** In Tell Familiar…, pin a wiki doc and an image, then ask for research on a topic, with a written plan. The request files to Research, and the badge shows "supervisor". Delegates run at `standard` or above. The result card carries a wiki doc and/or artifact attachment plus at least one link. An answer over 2000 chars arrives as an artifact.
3. **Thread.** Reply on that card with a follow-up. The answer uses the earlier context, all in the same card. Continue in chat opens a seeded chat.
4. **Run.** Right-click a kanban card, choose Hand to Familiar…, and pick Run. It is filed by rule or explicitly, and a worktree goal run nests under the request.
5. **Jev filing.** Hand a file to the avatar with no directive and no supervisor in the loop. It is filed by Jev, or by default when no keys are set. Re-file it while queued.
6. **Chat bridge.** In a chat, ask the agent to have Familiar look something up. A request appears, linked back to the chat. The chat agent later reads it with `kleron_familiar_result`.
7. **Ceiling.** Try to give Card triage looser tiers than the project access. It is refused.
8. **Regression.** The WS31-47 and WS31-38 scenarios still pass.

## Pass
Every step behaves as described, with no silent failures (errors go through `notifyError`). `npm run lint && npm run typecheck && npm run test:run` pass on the phase branch.
