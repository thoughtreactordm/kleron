---
taskId: 01M6CP8E2X22BSRD2KN0881ZPH
title: 'Discord adapter: gateway client, REST with rate limits, catch-up and status'
status: in-review
priority: medium
labels:
  - familiar
  - connectors
  - discord
workstream: WS32
workstreamId: WS32-3
dependsOn:
  - 01M6CP86KXNPWDF4JTP7PPM16E
effort: high
order: 2
created: '2026-11-01T23:14:04.506Z'
updated: '2026-11-02T00:19:07.361Z'
---
Spec: [[spec-familiar-connectors]] C5, §3.4. Uses the transport WS32-1 locked.

## Change
- `connectors/discord/gateway.ts`: identify (`GUILDS | GUILD_MESSAGES | MESSAGE_CONTENT`), heartbeat with jitter and missed-ack detection, resume, re-identify on invalid session, capped backoff on reconnect. Emits `MESSAGE_CREATE` and `INTERACTION_CREATE` as `InboundEvent`s.
- `connectors/discord/rest.ts`: send, edit, start a thread, register guild commands, answer interactions. Per-route buckets from `X-RateLimit-*`, honours 429 `retry_after`.
- `connectors/discord/index.ts`: implements `ChatConnector`. `threadKey` → thread lookup/creation through the hub's `connector_refs`. Interactions are acked within 3 s (`DEFERRED_UPDATE_MESSAGE` if the decision may be slow).
- Catch-up on reconnect: messages after the last seen id in the bound channel and its active threads.
- `status()` reports connecting / connected / error with the reason (bad token, missing intent, lost access).
- Delivery never blocks the notifier and reports its own failures; reconnects are transient (`swallowTransient`) until 5 minutes of failure.

## Acceptance
- Fake-gateway unit tests: identify → heartbeat → forced close → resume; invalid session → re-identify; a 429 is waited out; an interaction is acked inside 3 s.
- Live: connects with a real token and survives a network drop.
- Lint and typecheck pass.
