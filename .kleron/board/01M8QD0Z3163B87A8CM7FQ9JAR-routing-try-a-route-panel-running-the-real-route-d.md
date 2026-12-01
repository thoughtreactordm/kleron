---
taskId: 01M8QD0Z3163B87A8CM7FQ9JAR
title: 'Routing: "Try a route" panel running the real route decision live'
status: in-review
priority: medium
labels:
  - settings
  - routing
  - delegate
workstream: WS45
workstreamId: WS45-14
dependsOn:
  - 01M8QD0MPQW9CA9NE71QHEKTRV
order: 7
created: '2026-11-30T23:35:44.991Z'
updated: '2026-12-01T02:19:25.351Z'
---
Implements `spec-settings-routing` **RS10** (and the "Before this ships" item about using the real router).

**Scope**
- Expose the pure route decision so Try a route can't drift from the router. Preferred: move the decision function into `src/shared/delegate/route.ts`, which already holds the types, `ROUTING_POLICY` and `CLASS_FLOOR`, and have the main-process router call it. Fall back to an IPC wrapper around `kleron_delegate_route` only if the decision depends on main-only state, such as runnability or catalog. In that case pass that state in, and say which way you went in the PR.
- Panel inputs: task class, complexity 1–5, and an optional "Profiler unsure". Output: each step, the floor or rule applied, the model picked and the fallback. It updates live as the profile is edited.
- It does not simulate peer cap or Familiar runs (spec default). Say so in a muted line.
- Unit tests on the extracted decision covering floors, escalation and fallbacks.

**Done when:** for the same inputs, Try a route picks the same model as a real `kleron_delegate_route` call. Lint, typecheck and tests pass.
