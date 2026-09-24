---
taskId: 01M37JWHW8MMY917NJ74EJ43D6
title: 'kleron_delegate_route preview tool (gated, off by default)'
status: in-progress
priority: low
labels:
  - delegator
  - router
  - mcp
workstream: WS23
workstreamId: WS23-12
dependsOn:
  - 01M37JVCM1E9RCFA39086RN1CZ
effort: medium
order: 2
created: '2026-09-23T16:51:51.814Z'
updated: '2026-09-24T00:27:16.943Z'
---
**Goal:** An advanced-use MCP tool that shows what the router *would* pick without running anything. It's for debugging a ladder and for orchestrators that want to confirm before delegating. Off by default (decision D5). Spec: [[jev-decision-model-integration]] § Orchestrator surface.

### Scope
- Setting `agents.delegator.router.exposePreviewTool` (default **false**) in `src/shared/settings/{types,defaults,metadata}.ts`, with a toggle in the Router settings section (add it to WS23-11's section if that has already landed).
- `kleron_delegate_route(prompt, files?, wikiDocs?, minTier?, maxTier?, needs?, taskClass?)` → `{ profile, tier, baseTier, model, confidence, source, reasons[], escalationPath }`.
  - Calls the same `routeDelegate` path as WS23-8. This does make a real Jev call, which is cheap; there's no separate dry-run logic.
  - Does **not** start a job, doesn't write a route-log row, and doesn't count toward budgets.
- **Registered only when** the setting is on (and the router is enabled). When off, the tool is absent from the MCP tool list entirely, not merely refused. Check how other gated Kleron tools toggle registration and follow that pattern.
- The tool description makes clear it's diagnostic and that orchestrators should normally just call `kleron_delegate` without `model`.

### Tests
- Registration gating (off → absent, on → present).
- Output shape against a stubbed router.
- No job, log, or budget side effects.

### Verify
- Enable → the tool appears for a Claude session and returns a sensible route for a sample prompt. Disable → it's gone after the session restarts.
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
Push → in-review.
