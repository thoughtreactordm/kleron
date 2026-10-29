---
taskId: 01M64RRDHTA3V8ZQ6TQ3Z6XREX
title: >-
  Project access + directive UI: split the mandate form, seed Sidekick,
  @directive scoping
status: in-progress
priority: high
labels:
  - familiar
  - ui
  - p2.7
workstream: WS31
workstreamId: WS31-55
dependsOn:
  - 01M64RQJQNSJY8HNSZTD37X760
effort: high
order: 19
created: '2026-10-29T21:23:49.942Z'
updated: '2026-10-29T21:46:19.044Z'
---
Spec: [[spec-familiar-sidekick]] SK5, SK6, §4.3. Open question 6 (naming): the UI keeps **Mandates** for directives and calls the ceiling **Project access** unless the review decides otherwise.

## Change
- **Split `FamiliarMandateForm.vue` (~1050 lines).**
  - The ceiling fields (allowance, Claude billing, tiers, default agent, routing profile, checks, channels, human labels) move to a **Project access** form beside `FamiliarPolicy`. Changing it still clears its approval.
  - The **directive** form is small: name, one-line purpose, body, match rules (labels, workstreams, sources), optional agent or routing override, tighten-only tiers, sub-budget, schedule.
- **Mandates tab.** It lists each project's access entry with its live directives. Sidekick is seeded, marked as the default and can't be deleted. You can change which directive is the default.
- **Approval rules (SK6).** A narrowing-only directive goes live on save. One that schedules or overrides the agent waits for Approve. The form says which applies before you save.
- **Tell bar.** `@` scope offers directives (alongside runs, chains and mandates), sent as the explicit directive for the turn.
- **Palette, settings and tiers.** Add command palette entries for New directive and Project access. Any new settings key declares its `tier` (`ungated` under `familiar.enabled`).

## Acceptance
- You can create two directives on a project, and both are live at once. The ceiling form and the directive form each enforce their own approval rules.
- `@Research do X` runs under Research.
- Existing mandates show up migrated, as an access entry plus one directive.
- Lint, typecheck and tests pass.
