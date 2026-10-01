---
taskId: 01M37P038EQ2XMYW7AERBW3MHC
title: Tier assignment audit + mode-aware docs
status: in-review
priority: medium
labels:
  - experience-modes
  - settings
  - docs
workstream: WS24
workstreamId: WS24-7
dependsOn:
  - 01M37NYMQ61EXPDW0ZKSRNB4B3
  - 01M37NYXAD2299VKAYW1X9MGYE
  - 01M37NZ7MKWM7PSBDP617AJHYX
  - 01M37R44GZFKZEFJSY12MCTCYK
  - 01M37R4ESHNGRY1DRQFPMZ1640
  - 01M37R5HXGBZWHJXR0WG5FY3DR
effort: medium
order: 6
created: '2026-09-23T17:46:13.644Z'
updated: '2026-09-29T17:59:30.048Z'
---

**Goal:** A full pass after the mechanics land, making every existing feature flag, panel, and relevant non-boolean setting sit in the right mode, and documenting the model for users and agents. Spec: [[spec-experience-modes]] § 3.

### Scope

- Walk every key in `metadata.ts` (~250) and every panel, and confirm or assign its tier against the spec table. Beyond the keys handled in WS24-1, decide on:
  - non-boolean settings where Lite should differ (e.g. `chat.densityMode`, `preview.autoStartOnProjectOpen`, `startup.openAgents`, `general.minimalTopMenu`, LSP / format-on-save in Nimble vs Advanced)
  - MCP-facing flags (`agents.planFlow.enabled`, `agents.mcp.enabled`)

  Record each non-obvious call in a "Tier decisions" table appended to the spec.

- Keep the governance test green, with no `'ungated'` escape hatches without a one-line reason comment.
- Wiki: a user-facing "Experience modes" doc (what each mode includes, how to override, how to switch). Link it from `kleron-overview`.
- Check that the WS24-4 steer text and the WS24-5 step copy match the final tier table.

### Verify

- A walk through all three modes in the live app: the panel set, the settings badges, and the agent tool list all match the spec table.
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off

Push → in-review. Needs human sign-off on the tier table.
