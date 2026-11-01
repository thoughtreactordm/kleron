---
taskId: 01M6CP7X5ETBT9G453HTQ9QR7P
title: 'Probe: Discord Gateway and REST from Electron main with no dependency'
status: in-progress
priority: medium
labels:
  - familiar
  - connectors
  - discord
  - probe
workstream: WS32
workstreamId: WS32-1
effort: medium
order: 125
created: '2026-11-01T23:13:47.179Z'
updated: '2026-11-01T23:30:39.620Z'
---
Spec: [[spec-familiar-connectors]] C5, §3.4, §7 (gateway client risk). Locks or overturns C5 before any runtime card.

## Change
- A throwaway harness (gitignored, like the `.claude/ws31-live` live gate harness) that runs in Electron main (`ELECTRON_RUN_AS_NODE` is fine), using only the global `WebSocket` and `fetch` (Node 22.22 in Electron 39.8).
- Against a real bot in the owner's private server:
  - Gateway: identify with `GUILDS | GUILD_MESSAGES | MESSAGE_CONTENT`, heartbeat with jitter, forced disconnect → resume (`session_id`, `resume_gateway_url`, `seq`), invalid session → re-identify.
  - REST: register one guild slash command (`PUT /applications/{app}/guilds/{guild}/commands`), post a message with two buttons, start a thread from it, reply in the thread.
  - Interactions: a button click acked with `UPDATE_MESSAGE` under 3 s; a slash command answered.
  - Catch-up: type a message while the harness is down, then fetch it on restart with `GET /channels/{id}/messages?after=`.
  - Rate limits: read the `X-RateLimit-*` headers and note the buckets used.

## Findings to record
Add a "Probe findings" section to the spec: what worked, payload shapes we'll rely on, any surprises. If the hand-rolled gateway is fragile, switch C5 to `@discordjs/ws` + `@discordjs/rest` (not `discord.js`) and say why.

## Acceptance
- Every bullet above was seen working live, or the spec says why not and what replaces it.
- No code lands in `src/` from this card.
