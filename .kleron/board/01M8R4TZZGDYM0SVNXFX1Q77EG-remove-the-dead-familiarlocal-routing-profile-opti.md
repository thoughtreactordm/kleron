---
taskId: 01M8R4TZZGDYM0SVNXFX1Q77EG
title: Remove the dead familiarLocal routing-profile option
status: in-review
priority: low
labels:
  - hardening
  - dead-code
workstream: WS46
workstreamId: WS46-8
dependsOn:
  - 01M8R2KPREB9G2RDBE80M7MS93
order: 4
created: '2026-12-01T06:31:55.118Z'
updated: '2026-12-01T15:03:21.760Z'
---
Follow-up to WS46-2 ([[spec-codebase-hardening]] D2). `routeFamiliarRun` in `src/main/services/delegate/index.ts` was the only reader of `RoutingProfile.familiarLocal`, and WS46-2 deleted it with the WS31 engine. The flag still sits in the routing-profile type and probably in the Smart Routing settings UI.

## Scope
- Remove `familiarLocal` from the `RoutingProfile` type (`src/shared/delegate/route.ts`), its defaults and validation, and any Smart Routing / profile-editor control or description that sets it.
- Saved profiles that still carry the key must load cleanly: drop it on read, or confirm the parser ignores unknown keys.
- Update the tests that mention it.

## Done when
- No `familiarLocal` references remain, and existing routing profiles load and route unchanged.
- Lint, typecheck and tests pass.
