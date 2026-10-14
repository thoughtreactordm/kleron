---
taskId: 01M4TNWK653CJ2SVNGBA634QSP
title: >-
  Agents metrics: verify turn and credit counters (Claude turnCount, Kiro
  replay)
status: in-review
priority: medium
labels:
  - agents-panel
  - analytics
workstream: WS9
workstreamId: WS9-24
order: 5
created: '2026-10-13T13:05:34.915Z'
updated: '2026-10-13T18:52:52.005Z'
---
**Two run counters may be wrong. Both need a trace before any fix.**

## 1. Claude turn count
`agentRuns.ingestEvent` prefers an event's `turnCount` over counting `turn:end` (`src/renderer/src/stores/agentRuns.ts:209-210`). For Claude, that value is `StreamParserService.initCount` (`src/main/services/StreamParserService.ts:672, 1669`), which counts `system`/`init` messages. If a persistent `--input-format stream-json` session sends init only once, every Claude run reports 1 turn. The parser resets turn state on init, which suggests it may arrive every turn. Confirm with a 3-turn session.
- If it's wrong, read `result.num_turns`, or drop `turnCount` from Claude's usage event so the store counts `turn:end` like HTTP does.

## 2. Kiro credits on replay
`src/main/adapters/kiro/events.ts:384-401` adds every `turn_completion` summary's `usage` to the running `creditsUsed`. Replayed turns carry `replay: true` (`__fixtures__/replay-load.ndjson:17`) and don't appear to be skipped, so reopening a conversation may double its credits. Check whether something upstream already filters replays.
- If it's wrong, skip `replay` summaries for the running totals, and add a test with `replay-load-seed.ndjson`.

## Acceptance
- Each item is confirmed (with a fixture or trace) or ruled out, with a note on the card.
- Confirmed bugs are fixed with a regression test.

Origin: the Agents wide-mode metrics survey (after WS9-21).

## Findings (2026-10-13): both ruled out
**1. Claude turn count: not a bug.** Traced live with a 3-turn persistent `claude -p --input-format stream-json` session (Haiku). The CLI sent `system/init` before **every** turn (init, result, init, result, init, result, all with the same session_id), so `initCount` equals the turn count. The captured fixture `src/main/services/__tests__/fixtures/claude-session-totals.ndjson` shows the same thing: lines 1 and 8 are inits. Note that `result.num_turns` was **1 on every result**: it counts agentic turns per prompt, not session turns. The suggested fallback would have made every Claude run show 1, so don't switch to it.
- Locked: the F11 test in `StreamParserService.sessionTotals.test.ts` now asserts that the last `agent:usage` has `turnCount === 2`.

**2. Kiro replay credits: not a bug.** `KiroAcpSession.onUpdate` (`src/main/adapters/kiro/KiroAcpSession.ts:935`) drops any update marked `_meta.kiro.replay` before normalization. The replayed `turn_completion` summaries (`replay-load.ndjson` lines 17 and 23) therefore never reach `events.ts`. Only the live summary on line 48 is counted.
- Locked: the session/load test in `KiroAcpSession.test.ts` now asserts that exactly one billed `agent:usage` is emitted (`turnCount` 1, `creditsUsed` equal to the live turn's 0.01296). A mutation check that disabled the filter made the test fail.

Branch `ws9/metrics-counters`, commit d51a28ff (tests only, no production change).
