---
taskId: 01M8ET87QD8NK6QHKFZXK4CSQB
title: Delete the Antigravity Cascade adapter
status: in-review
priority: low
labels:
  - antigravity
  - cleanup
workstream: WS40
workstreamId: WS40-6
dependsOn:
  - 01M8ET7ZFNWDHPW3420YDEK7M7
  - 01M8ET7FGN9HNYS2SV12HZ9D37
  - 01M8ET730RW4QFNJRB5YPX0BH4
order: 0
created: '2026-11-27T15:33:44.810Z'
updated: '2026-11-27T23:05:09.277Z'
---
## Why

Once ACP chat and the ACP delegate runner land, the Cascade adapter exists only for an access path Google prohibits by name. Keeping two Antigravity transports is the parallel abstraction the DRY rule warns against. See `docs/provider-terms-audit.md` §7 P0.4.

## Scope

- Remove `src/main/adapters/antigravity/` Cascade code: 19 source files (~8,800 lines) plus about 16.7k lines of tests, fixtures and live harnesses.
- Remove dependents: Cascade imports in `src/main/services/delegate/runners.ts` and `roster.ts`, `useAntigravityModels`'s language-server discovery, and the `antigravity.overrideIdeVersion`, `antigravity.transport`, `antigravity.backgroundWaitMaxSeconds` and `antigravity.endCommandsOnClose` settings. Keep any keys the ACP transport still uses.
- Migrate saved settings and chats that reference the Cascade transport to ACP.
- Retire the WS21 (Antigravity Cascade) workstream.
- Update the `google-gemini-dropped` agent memory and any wiki docs that describe Cascade as the Google integration.

## Done when

No code spawns `language_server` or sends `--override_*` flags; `npm run lint && npm run typecheck` and the test suite pass.
