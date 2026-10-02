---
taskId: 01M3YNZ3NBEYJD4F0P0TDE463D
title: 'cascade: one rule for unknown step types and statuses'
status: backlog
priority: medium
labels:
  - antigravity
  - cascade
  - diagnostics
workstream: WS21
workstreamId: WS21-28
effort: medium
order: 137
created: '2026-10-02T16:08:13.232Z'
updated: '2026-10-02T16:08:13.232Z'
---
**New step types and statuses arrive with Antigravity updates, and each time we've handled them case by case after something broke. For example, `QUEUED` was counted as settled, and typed steps arrived where we expected `generic`. Decide once how an unknown value is treated, and make it visible.**

ACP's rule is to tolerate the unknown ([extensibility.mdx](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v1/extensibility.mdx)). Unrecognised notifications are ignored, every enum has an `other` value, and nothing the client doesn't understand ends a session. avenor emits an `unsupported_step_type` diagnostic for any step it doesn't map, and carries on ([`trajectory.go`](https://github.com/sdougbrown/avenor/blob/main/internal/runtime/agy/trajectory.go)).

## Rule

- **Unknown step type:** render it as a generic step using whatever text it carries. Never end the turn because of it.
- **Unknown status:** treat it as "not finished", so it holds the batch the same way `RUNNING` does today. Once the server-idle signal from WS21-29 exists, use that to end the turn.
- **Unknown interaction type** on a `WAITING` step: show a neutral card saying Antigravity is asking for something Kleron can't answer, with a Stop button. Don't cancel silently.
- Log each unknown value **once per session** as `antigravity:unknown-value`, with its raw name, the step index and the server version. A new Antigravity release then shows up in diagnostics before it shows up as a bug.

## Work

- Put the rule in one place, next to the status and step-type constants WS25-5 consolidated.
- Add a short "Unknown values" section to `PROTOCOL.md` describing it.

## Test

- Unit: a step with `CORTEX_STEP_TYPE_SOMETHING_NEW` renders as generic and the turn continues.
- Unit: a status `CORTEX_STEP_STATUS_SOMETHING_NEW` holds the batch and doesn't end the turn.
- Unit: two unknown steps of the same type produce one diagnostics entry.
