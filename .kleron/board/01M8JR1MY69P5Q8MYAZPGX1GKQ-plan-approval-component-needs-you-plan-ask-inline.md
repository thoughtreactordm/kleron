---
taskId: 01M8JR1MY69P5Q8MYAZPGX1GKQ
title: 'Plan approval component: Needs-you `plan` ask + inline chat card'
status: in-review
priority: high
labels:
  - v1
  - planning
  - ui
workstream: WS43
workstreamId: WS43-10
dependsOn:
  - 01M8JR18RJGMW815AA7GR7DS7D
order: 1
created: '2026-11-29T04:12:09.540Z'
updated: '2026-12-04T18:58:14.838Z'
---
Spec: [[spec-spec-to-ship]] §v1 B-lite, Approval component (K41, K44, K47).

Let the owner approve or reject a plan, and cut its cards in one step.

- One Vue component used in two places: the Hub Needs-you ask (`plan` kind, beside HubSquadAsk) and an inline chat card for chat runs (like the permission and plan cards).
- It shows a link to the plan section (opens the wiki at the anchor) and a checklist of proposed cards: `UCheckbox`, title, anchor, and a lane `USelect` (To Do or Agent To Do).
- **Approve** creates the ticked cards in one batch (`KanbanService`), with `plannedFrom`, `specRef`, the planning card's `workstream`, and `dependsOn` mapped from indices to new taskIds. It then moves the planning card to Done with `planned` filled in (K47) and clears the pending plan.
- **Reject** takes a note (`UTextarea`), moves the planning card back to Backlog, appends the note to it, and marks the plan section *rejected* in the spec. It doesn't delete the section.
- Failures (a partial batch, a wiki write) use `notifyError` with Retry. A partial batch must not leave orphaned cards; roll back or resume.
- Nuxt UI only.
