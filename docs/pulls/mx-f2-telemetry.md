# F2: Telemetry & observability

**Branch:** `mx/f2-telemetry`
**Card:** https://www.notion.so/361735a359b281d08a8dcec57380b428
**Phase:** F: Regression & Rollout

## Summary

Adds structured JSON lifecycle logging to `ClaudeStreamSession` and extends the Cost HUD with session lifetime, turn count, rate-limit status, and cache-miss warnings.

- **Structured lifecycle logging** — `ClaudeStreamSession` now emits structured JSON logs for every significant lifecycle event: spawn, sendUser, interrupt, exit, idle-timeout, replay-attempted, and replay-failed. Log entries include session ID, timestamp, and relevant context so session traces are parseable and searchable.
- **Cost HUD: session lifetime + turn count** — `ChatUsageHUD.vue` and `usage.ts` track elapsed session time and the number of turns completed, surfacing both metrics in the HUD alongside existing token/cost data.
- **Rate-limit HUD pill** — `StreamParserService` parses `rate_limit_event` messages from the stream and emits them to the renderer; the HUD renders a pill when the agent is quota-limited, giving real-time visibility into throttle state.
- **Cache-miss warning** — `StreamParserService` detects `cache_miss_reason: tools_changed` events (per R3) and forwards them; the HUD shows a warning indicator when tool-change cache busting is occurring.
- **Shared stream event types** — New event discriminants added to `src/shared/streamEvents.ts` to type the new `rate_limit_event` and `cache_miss_reason` payloads across process boundaries.

## Files Changed

- `src/main/services/ClaudeStreamSession.ts` — structured JSON logs emitted for all session lifecycle events
- `src/main/services/StreamParserService.ts` — `rate_limit_event` and `cache_miss_reason: tools_changed` detection and forwarding
- `src/renderer/src/components/chat/ChatUsageHUD.vue` — session lifetime, turn count, rate-limit pill, and cache-miss warning UI
- `src/renderer/src/stores/usage.ts` — state fields for lifetime, turn count, rate-limit status, and cache-miss flag
- `src/shared/streamEvents.ts` — type discriminants for new stream event payloads

## Test Plan

- [ ] Start a session and verify structured JSON log entries appear for spawn, sendUser, interrupt, exit, and idle-timeout events
- [ ] Confirm Cost HUD shows session lifetime (elapsed time) and turn count that updates each turn
- [ ] Simulate or observe a `rate_limit_event` — verify a rate-limit pill appears in the HUD
- [ ] Simulate or observe a `cache_miss_reason: tools_changed` event — verify the cache-miss warning shows in the HUD
- [ ] Confirm no regression in existing HUD metrics (token counts, cost, model display)
- [ ] Open a non-Claude-stream session (other brand) — confirm its HUD display is unaffected
