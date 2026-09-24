---
taskId: 01M37JW0EMRDWAGHAMEM3N0KS7
title: Route tier badge + profile popover on delegate job rows
status: in-progress
priority: medium
labels:
  - delegator
  - router
  - ui
workstream: WS23
workstreamId: WS23-10
dependsOn:
  - 01M37JVCM1E9RCFA39086RN1CZ
effort: medium
order: 1
created: '2026-09-23T16:51:33.970Z'
updated: '2026-09-24T00:22:41.864Z'
---
**Goal:** Make routing decisions visible where delegate jobs already appear (decision D9). Show a tier badge on AgentsPanel rows and ChatWaitingBar chips, with a popover explaining the decision. Spec: [[jev-decision-model-integration]] § Visibility.

### Scope
- Consume `BackgroundTask.route` (`{ tier, model, source, confidence?, hops }`, populated by WS23-8) through the existing `agent:task-*` → BackgroundTask pipeline. No new store or event.
- **Badge:** Nuxt UI `UBadge`, size xs, with tier → semantic color (`local` neutral, `cheap` success, `standard` info, `strong` warning). Add a small source marker: a `heuristic` source shows a subtle icon so you can tell Jev was bypassed. Explicit-id jobs show **no** badge.
- **Popover** (`UPopover` on the badge) shows:
  - profile: task class, complexity, and the flags that are true
  - confidence
  - source and decision transport
  - the chosen model
  - the `reasons[]` trail
  - escalation hops (tier → model → error)
- Build with Nuxt UI semantic utilities and `type-*` classes; no `<style scoped>` ([[nuxt-ui-no-scoped-css]]). Look up `UBadge` / `UPopover` in the Nuxt UI MCP first.
- Reuse one small shared component (e.g. `DelegateRouteBadge.vue`) in both surfaces rather than duplicating it.
- Watch for per-conversation leakage: read tasks through the `*For(convId)` accessors, not focused projections ([[chat-store-focused-projections-trap]]).

### Verify
- Routed job → badge + popover render correctly in both AgentsPanel and ChatWaitingBar. An escalated job shows its hops. An explicit job shows no badge.
- Verify in the live app with screenshots. `npm run lint && npm run typecheck` green.

### Lifecycle / sign-off
Push → in-review. Needs human GUI verification.
