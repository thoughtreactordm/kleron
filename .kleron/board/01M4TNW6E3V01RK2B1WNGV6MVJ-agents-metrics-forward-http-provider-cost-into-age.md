---
taskId: 01M4TNW6E3V01RK2B1WNGV6MVJ
title: 'Agents metrics: forward HTTP provider cost into agent:usage'
status: in-review
priority: medium
labels:
  - agents-panel
  - analytics
  - http-agentic
  - bug
workstream: WS9
workstreamId: WS9-22
order: 0
created: '2026-10-13T13:05:21.857Z'
updated: '2026-10-13T18:16:53.472Z'
---
**OpenRouter and Vercel Gateway runs show $0 in the Agents panel even though the provider reports the real charge.**

`src/main/adapters/http-agentic/stream.ts:161-162` reads the charge (`chunkCostUsd`: OpenRouter `usage.cost`, Vercel `providerMetadata.gateway.cost`) into `TurnUsage.costUsd`. The `usage` emitter in `src/main/adapters/http-agentic/session.ts:357-378` accumulates input and output tokens but never reads `u.costUsd`. Nothing else in the adapter consumes it.

## Work
- Keep a running `totalCostUsd` on the session entry next to `totalInputTokens` and `totalOutputTokens`.
- Emit it on `agent:usage` as `costUsd`, the cumulative session cost that `agentRuns.ingestEvent` (`src/renderer/src/stores/agentRuns.ts:211`) already takes. Also emit `turnCostUsd` if the shared `StreamEvent` has that field (check `src/shared/streamEvents.ts:235-291`).
- Only emit cost when the provider reported one. Ollama and Kimi must keep showing no cost, not `$0.00`.

## Acceptance
- An OpenRouter or Vercel run's cost shows up in the chat usage HUD and in the Agents panel Cost column, and survives a reload.
- Ollama runs are unchanged.
- Add a unit test in `src/main/adapters/http-agentic/__tests__/` that feeds a usage-with-cost chunk and asserts the emitted `costUsd`.

Origin: the Agents wide-mode metrics survey (after WS9-21).
