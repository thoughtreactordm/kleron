---
taskId: 01M6CP8XX2WWWE9998DPVK0E90
title: >-
  Outbound: notices become Discord messages, one thread per request, at
  summaries or counts detail
status: in-progress
priority: medium
labels:
  - familiar
  - connectors
  - discord
workstream: WS32
workstreamId: WS32-5
dependsOn:
  - 01M6CP8PMXMBSD2NFWXQXGN5FA
effort: medium
order: 0
created: '2026-11-01T23:14:20.703Z'
updated: '2026-11-02T00:46:06.429Z'
---
Spec: [[spec-familiar-connectors]] C6, §3.3, §3.6, §4 (escaping).

## Change
- Hub rendering for each notice kind in the §3.6 catalogue: approval (summary, why, impact, git target, waiting count, Approve/Deny), parked, finished (the supervisor's last readable update, clipped), brief (clipped, "Full brief in Kleron"). Reads the `Approval` row and request card from the store at render time; caches nothing.
- `detail = 'counts'`: title plus the `waitingLine` count sentence, no buttons.
- `allowApprove = false`: approvals render without buttons ("Approve in Kleron").
- Threads: the first message for a request opens a thread named after its headline, recorded in `connector_refs`; later messages for that request post into it.
- Mentions: approvals and parked runs mention the owner. Every message sends `allowed_mentions: { parse: [], users: [ownerId] }`.
- Escaping: outside text (PR titles, ticket text, commit messages) is escaped for Discord markdown. Clip to 2000 characters.
- Artifacts: "Full answer in Kleron: artifact *title*" (no deep link).
- Coalescing: several notices within a few seconds for one target become one message.
- Approval deliveries are recorded with `store.addDelivery`.

## Acceptance
- Unit tests: each kind at both levels; a PR title containing `@everyone` and markdown renders inert; `custom_id`s fit 64 bytes; clipping.
- Live: an approval in a request arrives in that request's thread and pings the phone.
- Lint and typecheck pass.
