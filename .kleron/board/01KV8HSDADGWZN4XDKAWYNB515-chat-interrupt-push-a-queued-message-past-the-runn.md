---
taskId: 01KV8HSDADGWZN4XDKAWYNB515
title: Chat interrupt / push a queued message past the running turn
status: in-review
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
updated: '2026-07-25T18:21:50.788Z'
---
**Agent:** claude-opus-5 (effort: high) · A separate interrupt action steers a running turn mid-stream.

**Goal:** Redirect a running agent without losing the session. Shipped as **Push**: promote a queued message past the in-flight turn.

### Premise correction
The card assumed stream-json accepts mid-turn NDJSON input, so steering could happen *without stopping the turn*. It doesn't — a user message written to stdin mid-turn is not injected into the running turn. What the transport does expose is a first-class `interrupt` control request. So Push = **interrupt, then send to the same session**, which is what Claude Code's own Esc-then-type does. Agreed with the user before implementing.

### Scope
- `src/main/services/ClaudeStreamSession.ts` — `interrupt()` rewritten from `proc.kill('SIGINT')` to a `{subtype:'interrupt'}` control request, so the persistent session survives and the pushed prompt lands on the same agent instead of forcing a history-replay respawn. SIGINT retained as a 4s fallback, disarmed when the turn's `result` arrives; cleared on stop/exit/error via `clearInterruptFallback`.
- `Chat.vue` — `pushQueued(id)`: `takeQueued` → `stopCurrentTurn(convId, { pauseQueue: false })` → `dispatchQueued`.
- `ChatQueueBar.vue` — per-message Push action.
- Palette "Chat: Push Next Queued Message" + `chat.queue.pushNext` (ctrl+alt+p), routed through a store request counter since dispatch needs composer context.

### Agent-agnostic by construction
No brand gating and no disabled-with-tooltip fallback. Push is `stopCurrentTurn` + `dispatch`, and `AgentSessionService.interrupt()` (`src/main/services/AgentSessionService.ts:74`) already dispatches per brand to ClaudeStreamSession, CodexExecSession, CursorExecSession and HttpAgenticSession. Claude gets the richer in-band control request underneath; every other brand stops via its own abort path and resumes on the next prompt. Same action, same UI, all brands.

### Also shipped
Escape stops the turn in the viewed conversation (`chat.stopTurn`, rebindable). Scoped to the chat panel in bubble phase — a capture-phase Escape would have broken modal/popover/typeahead dismissal app-wide while streaming — and it bails on `e.defaultPrevented` so dismissing the @-file typeahead doesn't also kill the turn. Plus a "Chat: Stop Current Turn" palette entry.

### Verify
- `npm run lint && npm run typecheck` — clean. 653/655 tests pass (2 pre-existing failures unrelated to this work).
- **Outstanding — needs a human at the GUI:** Push visible on queued messages during generation; the pushed message reaches the agent and it adjusts; the same flow works on a non-Claude brand.
- **Unproven assumption:** whether the installed Claude CLI honors the `interrupt` control subtype, or silently falls through to the 4s SIGINT fallback. Watch for `interrupt-fallback-sigint` in the ClaudeStreamSession log — if it appears, the in-band path isn't working and the session is still being killed.

### Lifecycle / sign-off
Merged to main (758a3ca, 6d40e53, 84d7199), awaiting GUI verification. Context: [[pre-1-0-backlog-triage]].
