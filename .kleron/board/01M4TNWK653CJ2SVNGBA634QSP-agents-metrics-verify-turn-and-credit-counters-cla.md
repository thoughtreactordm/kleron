---
taskId: 01M4TNWK653CJ2SVNGBA634QSP
title: >-
  Agents metrics: verify turn and credit counters (Claude turnCount, Kiro
  replay)
status: todo
priority: medium
labels:
  - agents-panel
  - analytics
  - bug
  - needs-repro
workstream: WS9
workstreamId: WS9-24
order: 7
created: '2026-10-13T13:05:34.915Z'
updated: '2026-10-13T13:10:15.319Z'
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
