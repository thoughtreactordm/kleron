---
taskId: 01M8ET7FGN9HNYS2SV12HZ9D37
title: Add an ACP delegate runner for Antigravity API key sessions
status: in-review
priority: high
labels:
  - antigravity
  - acp
  - delegate
workstream: WS40
workstreamId: WS40-3
dependsOn:
  - 01M8ET7ZFNWDHPW3420YDEK7M7
order: 3
created: '2026-11-27T15:33:20.018Z'
updated: '2026-11-27T19:56:48.971Z'
---
## Why

Delegates are allowed on Gemini only with an API key or Vertex. Google recommends that route for third-party agents, and the WS40-4 probe ([[spike-agy-acp-probe]]) showed `agy acp` runs unattended, parallel turns on a key with no fallback to the subscription. Going ACP only (decided 2026-11-27) means Google has one transport: this card replaces the planned Gemini HTTP provider.

## Approach

A delegate runner on the shared ACP client lifted out by the ACP chat card (so it depends on that card), next to the existing runners in `src/main/services/delegate/runners.ts`. Kiro can get a runner on the same seam later.

- **Auth:** spawn `agy acp` with the user's key in `GEMINI_API_KEY` and call `authenticate { methodId: "gemini-api-key" }`, or `agent-platform` for Vertex (Application Default Credentials). The key is a secret setting stored through `SecretsService`, shared with the chat transport's API key option.
- **Subscription gate:** refuse to dispatch if `session/new` returns `_meta.antigravity.tier`. That field means the session is on a subscription, which can happen if the key is missing or `agy` falls back to the saved sign-in. Fail the job with a clear error; never retry on the subscription.
- **Unattended mode:** pick the mode from the delegate's write permissions (`plan` for read-only, `accept-edits` or `auto` for write). Only use `--dangerously-skip-permissions` behind the same gating Kleron applies to other unattended runners.
- **Errors:** recognise the in-band `⚠ agent executor error:` message chunk (it ends with `end_turn`) and fail the job with the provider error and a remedy, e.g. "Top up AI Studio billing" for 402 `RESOURCE_EXHAUSTED`.
- **Roster:** models from the key session's `configOptions` (Gemini only, 25 ids in the probe), with pricing and context sizes for the router.
- **Tools:** attach the conversation-scoped Kleron MCP endpoint through `mcpServers` if the delegate needs Kleron tools. `agy` brings its own read, edit and shell tools.

## Done when

- Router and roster can pick Gemini models when an API key or Vertex is configured, and never when only a subscription is.
- Tests cover the tier gate and the in-band error mapping; `npm run lint && npm run typecheck` pass.
