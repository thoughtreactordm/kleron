---
taskId: 01KV8HSDADGWZN4XDKAWYNB515
title: Chat interrupt / mid-turn interjection (capability-gated)
status: backlog
priority: high
labels:
  - renderer
  - chat
  - interrupt
  - stream-session
workstream: WS10
workstreamId: WS10-6
dependsOn:
  - 01KV8HKVT12Z691BCDGJAB0QJB
effort: high
order: 33
created: '2026-06-16T15:46:20.108Z'
updated: '2026-06-16T15:46:20.108Z'
---
**Agent:** _tbd_ (effort: high) · A separate interrupt action steers a running turn mid-stream where the transport supports it (Claude stream-session).

**Goal:** Inject mid-turn steering to redirect an agent without stopping the turn. Fallback on brands without mid-turn input: action unavailable (or abort+resend) — defined here.

### Scope
- `src/main/services/ClaudeStreamSession.ts:140-410` — add `interrupt(conversationId, steeringMessage)` writing a steering input to the live session's stdin (stream-json supports mid-turn NDJSON input).
- `src/renderer/src/components/panels/chat/Chat.vue:366-376` — add a "Steer" button beside Stop during generation → inline input → `window.api.claudeStreamInterrupt(convId, msg)`.
- Preload/main IPC: `claudeStreamInterrupt` → `ClaudeStreamSessionService.interrupt()`.
- Non-supporting brands: disable the button with a tooltip (or wire abort+resend).

### Verify
- Claude session: Steer visible during generation; message reaches the agent mid-turn; agent adjusts. Non-Claude: disabled with tooltip.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on the universal queue card. Push → in-review. Context: [[pre-1-0-backlog-triage]].
