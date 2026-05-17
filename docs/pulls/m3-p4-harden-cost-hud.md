# Harden cost/token HUD — renderer-side reactivity & real-time updates

**Branch:** `m3/p4-harden-cost-hud`
**Card:** https://www.notion.so/361735a359b281c1b4f8e3715a98bde6
**Phase:** P4: Response Parsing & Context

## Summary

Hardens the chat usage HUD by fixing non-Claude parser data gaps, adding a 5h window elapsed-time progress bar, and clearing stale rate-limit indicators on window reset.

- **Non-Claude parser lifecycle tracking** — Codex, Gemini, and Pi parsers now track `turnCount` and `sessionStartedAt` internally and emit an initial `agent:usage` event on session start, so the HUD shows session lifetime and turn count immediately for all agent types.
- **5h window usage bar** — New progress bar derived from `fiveHourResetsAt` showing elapsed percentage of the 5h rolling window. Color-coded (green < 50%, yellow < 80%, red >= 80%), with numeric percentage display alongside the countdown timer. Forced-red and "overage" label when consuming overage capacity.
- **Stale rate-limit pill clearance** — The RATE LIMITED / THROTTLED pill now auto-clears when the 5h window countdown reaches zero, preventing stale indicators from persisting after the window resets.

## Files Changed

- `src/main/services/CodexParserService.ts` — Added `turnCount`/`sessionStartedAt` state, emit initial `agent:usage` on `thread.started`, include turn metadata in `turn.completed` usage event
- `src/main/services/GeminiParserService.ts` — Added `turnCount`/`sessionStartedAt` state, emit initial `agent:usage` on `init`, include turn metadata in `result` usage event
- `src/main/services/PiParserService.ts` — Added `turnCount`/`sessionStartedAt` state, emit initial `agent:usage` on `session`, include turn metadata in `turn_end` usage event
- `src/renderer/src/components/chat/ChatUsageHUD.vue` — Added 5h elapsed bar with percentage, color-coded thresholds, stale pill clearance logic, updated `hasContent` guard

## Test Plan

- [ ] Run a Claude agent session and verify the HUD shows context window bar, 5h elapsed bar with percentage, and countdown updating in real-time
- [ ] Verify the 5h bar color transitions: green when fresh, yellow past 50%, red past 80%
- [ ] Trigger a rate-limit event and verify the pill appears; wait for window reset and verify it auto-clears
- [ ] Run a Codex/Gemini/Pi agent and verify session lifetime and turn count display immediately on start
- [ ] Verify that mid-stream cost updates (during long Claude responses) cause the HUD to update without waiting for turn completion
- [ ] Verify the "overage" label appears when `isUsingOverage` is true
