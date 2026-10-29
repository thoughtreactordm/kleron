---
taskId: 01M64RQJQNSJY8HNSZTD37X760
title: 'Project access + directives: split the mandate in the data model and engine'
status: in-review
priority: high
labels:
  - familiar
  - architecture
  - p2.7
workstream: WS31
workstreamId: WS31-52
dependsOn:
  - 01M61AC7G24J3YP53NHR8EK0GK
  - 01M5ZS80WVFEWGBB85ETZY277T
effort: high
order: 16
created: '2026-10-29T21:23:22.482Z'
updated: '2026-10-29T21:46:19.013Z'
---
Spec: [[spec-familiar-sidekick]] SK5, SK6, §4.3, §5.

## Why
A project has at most one active mandate (`assertNoOtherActive`, `src/main/familiar/mandates.ts`), because runs look up their mandate by project root (`RunEngine.mandateFor`). The mandate bundles the project's ceiling with one scope directive, so several directives can't be live at once.

## Change
- **Types and tables.** Add `ProjectAccess` (the ceiling: allowance, outward tiers, default agent, routing profile, checks, channels, humanLabels, approval) and `Directive` (name, purpose, body, status, isDefault, match rules, optional agent, routing profile, tighten-only tiers, sub-budget, schedule, approval). Shapes are in §5.
- **Migration.** Each project mandate becomes a project access entry plus one directive. The personal mandate becomes the personal project access plus a seeded **Sidekick** default. `runs` gains `directive_id`. `ownerships` gains `directive_id`.
- **Engine.** `mandateFor(projectRoot)` → `accessFor(projectRoot)`. `submitGoal`, `assign`, `supervise`, `submitUpkeep` and chain episodes take an explicit `directiveId`, defaulting to the access's default directive until filing (§4.4) lands. `buildRunPrompt` and `buildSupervisorPrompt` include only the run's directive body.
- **SK6 checks.** A directive's tiers can't loosen past the access ceiling. Its budget is charged alongside the access ledger and stops at whichever cap it reaches first. A directive needs approval only when it schedules or overrides the agent.
- **Callers.** Brief, uptime, `supervisorSnapshot` and the proposals that revise a mandate body now target a directive.
- **IPC.** The existing mandate calls keep working through a compatibility layer until card 2 replaces the UI.

## Acceptance
- Two live directives on one project. Runs under each get their own directive body in the prompt and share the project's daily cap.
- The migration round-trips existing mandates with no change in run behaviour. The WS31-47 and WS31-38 scenarios still pass.
- A directive that tries to loosen past the ceiling is rejected.
- `npm run lint && npm run typecheck && npm run test:run` pass.
