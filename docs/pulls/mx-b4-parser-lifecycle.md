# B4: Parser — turn vs session lifecycle

**Branch:** `mx/b4-parser-lifecycle`
**Card:** https://www.notion.so/361735a359b28187bc32c642cf571e6c
**Phase:** B: Core Transport

## Summary

Introduces per-parser `transportMode` state (`'one-shot' | 'stream-session'`) so stream-session parsers emit turn-scoped lifecycle events while one-shot parsers remain unchanged.

- **`TransportMode` type and `AgentParser` state** — Added `TransportMode` union to shared `streamEvents.ts`. `AgentParser` gains a `transportMode` property (defaulting to `'one-shot'`), an `initCount` counter tracking `system/init` events, and a `turnStartIndex` marking the ring buffer position at each turn boundary.
- **Stream-session `system/init` handling** — In stream-session mode, `system/init` emits `turn:start` and advances `turnStartIndex`. On the very first init only, it also emits `agent:started` for timeline compatibility. Subsequent inits skip the started lifecycle entirely.
- **Stream-session `result` handling** — In stream-session mode, `result` emits `turn:end` (with per-turn cost data) instead of `agent:complete`. One-shot mode continues to emit `agent:complete` as before.
- **Stream-session `finalize()` handling** — `agent:complete` / `agent:exit` only fire on actual process exit in stream-session mode, not at end of each turn.
- **`extractHandoff()` turn scoping** — In stream-session mode, handoff extraction scans only events from `turnStartIndex` forward. One-shot mode scans the full ring buffer, preserving existing behavior.
- **Renderer event routing** — `stdoutParser.ts` routes `turn:start` and `turn:end` to the chat store. `turn:end` is recognized as a completion event so `completeAgentMessage` fires correctly.
- **`ClaudeStreamSession` integration** — `ClaudeStreamSession.start()` passes `'stream-session'` as `transportMode` when attaching the parser.

## Files Changed

- `src/shared/streamEvents.ts` — added `TransportMode` type export
- `src/main/services/StreamParserService.ts` — added `transportMode`, `initCount`, `turnStartIndex` to `AgentParser`; modified `system/init`, `result`, `finalize()`, `extractHandoff()`, and `attach()` for dual-mode lifecycle
- `src/main/services/ClaudeStreamSession.ts` — passes `'stream-session'` transport mode to `StreamParserService.attach()`
- `src/renderer/src/types/timeline.ts` — added `'turn:start'` and `'turn:end'` to `TimelineEventType` union
- `src/renderer/src/utils/stdoutParser.ts` — routes `turn:start` / `turn:end` events to chat store; `turn:end` triggers message completion

## Test Plan

- [ ] Run an agent via the normal one-shot flow (Claude, Codex, etc.) — verify chat message completes, timeline shows `agent:started` → `agent:complete`, and handoff extraction works identically to before
- [ ] Trigger a Claude stream session (B3 IPC surface) — verify first turn emits both `agent:started` and `turn:start`
- [ ] Send a second turn in a stream session — verify only `turn:start` fires (no duplicate `agent:started`)
- [ ] Verify each stream-session `result` emits `turn:end` (not `agent:complete`) and the chat message completes correctly
- [ ] Kill / exit a stream session process — verify `agent:complete` fires on actual process exit
- [ ] Verify `extractHandoff()` in stream-session mode only returns events from the current turn, not previous turns
