---
taskId: 01M8ET787WWGS7B40S6ZE3G88R
title: Put the Antigravity Cascade adapter behind an informed opt-in
status: in-review
priority: high
labels:
  - p0
  - antigravity
  - stopgap
workstream: WS40
workstreamId: WS40-2
order: 2
created: '2026-11-27T15:33:12.569Z'
updated: '2026-11-27T17:39:50.576Z'
---
## Why

Stopgap until Antigravity chat moves to `agy acp`. Today the Cascade adapter is on for anyone with Antigravity installed, with no gate and no warning, and the risk falls on the user's Google account. This makes it the user's informed choice. It does not make Kleron compliant. See `docs/provider-terms-audit.md` §7 P0.1.

## Scope

- Add an `antigravity.enabled` key to `src/shared/settings/schema.ts`, default `false`, with a `tier` in `metadata.ts`.
- Wire it into the matching Settings tab, with a description that says plainly that using Antigravity through third-party software breaches Google's terms, can get the user's Antigravity/Gemini accounts suspended, and that Google may have humans review Interactions and use them for training even with telemetry off.
- While it's off, the brand is hidden from model pickers and no language server is spawned or discovered (`useAntigravityModels`, `checkInstalled()` included).
- Existing installs migrate to off; users who chose Antigravity in a chat see a notice explaining why it's gone, with an Open settings action.

## Out of scope

Removing the `--override_ide_name` / `--override_user_agent_name` flags. The backend probably rejects the build without them, and the adapter is being replaced, not fixed.
