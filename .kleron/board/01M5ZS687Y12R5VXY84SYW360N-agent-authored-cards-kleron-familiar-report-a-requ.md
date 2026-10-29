---
taskId: 01M5ZS687Y12R5VXY84SYW360N
title: >-
  Agent-authored cards: kleron_familiar_report, a required why on
  kleron_familiar_request, rationale for gate-raised approvals
status: in-review
priority: high
labels:
  - familiar
  - architecture
  - p2.5
workstream: WS31
workstreamId: WS31-32
dependsOn:
  - 01M5ZS5CVMFMSD2TYDGSYD2CAF
effort: medium
order: 177
created: '2026-10-27T22:55:11.100Z'
updated: '2026-10-28T23:20:09.708Z'
---
**Goal:** The agent tells you, in its own words, what it is doing and why it needs an approval. Spec: [[spec-familiar-summary]] S6, §4.4.

### Scope
- **`kleron_familiar_report { headline, body?, next? }`:**
  - It is a new `kleron_familiar_*` tool (see `toolBridge.ts`), available only inside a Familiar run.
  - It appends a `FamiliarCardUpdate` (`author: 'agent'`) to the calling run's card and emits the `cards` topic.
  - It is `auto`-tier, since it is local and writes to the user's own feed. Add it to the policy table.
- **`kleron_familiar_request`** gains a required `why: string` and an optional `impact: string`.
  - Both are stored on the approval (`ApprovalRequest` / `Approval`, plus a store migration).
  - A request with no `why` fails validation with a message telling the agent what to include.
- **Gate-raised approvals** (the `deny-queue` branch in `RunEngine.ts`): the denial text the agent sees tells it to call `kleron_familiar_request` with a `why` for the same action. If one arrives for the same grant, attach its `why` to the queued approval rather than queueing a second one.
- **Run prompt** (`prompt.ts`):
  - Report at milestones (started, a plan, blocked, done) with `kleron_familiar_report`.
  - A good `why` names the goal it serves and what was checked first.
  - Keep it short. The prompt is the main lever here; see the memory on Claude ignoring tool descriptions.

### Verify
- Unit tests:
  - a report updates the right run's card
  - a request without `why` is rejected
  - a gate-raised approval picks up a later `why` and isn't duplicated
- A real Claude run posts at least a start and a done report, and its approval shows a Why.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the P2.5 release's integration branch. Push, then In Review.
