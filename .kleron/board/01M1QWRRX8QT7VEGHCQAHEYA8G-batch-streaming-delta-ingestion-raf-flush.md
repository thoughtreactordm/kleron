---
taskId: 01M1QWRRX8QT7VEGHCQAHEYA8G
title: Batch streaming delta ingestion (rAF flush)
status: in-progress
priority: high
labels:
  - perf
  - chat
  - streaming
workstream: WS20
workstreamId: WS20-5
dependsOn:
  - 01M1QWQXA7FHST4VB6M989ZA8F
effort: high
order: 7
created: '2026-09-05T04:21:00.967Z'
updated: '2026-09-06T19:22:18.532Z'
---
Tier 1.1 of [[spec-chat-performance]]. `appendPart` (`src/renderer/src/stores/chat.ts:844`) currently mutates reactive state, rebuilds `msg.content` via `buildFlatContent`, and bumps the scroll counter **per token** — every delta is a full reactivity flush.

**Scope**
- Buffer incoming parts per streaming message; flush to reactive state once per animation frame (~16–33 ms), coalescing text/thinking concats in the buffer.
- `notifyScroll` moves into the flush (one bump per frame).
- Stop rebuilding `msg.content` per delta — run `buildFlatContent` once at turn completion (it feeds persistence + the fallback renderer, not live rendering). Audit the other `buildFlatContent` call sites (`chat.ts:1469`, `:1476`, `:2565`, `:2635`) for the same treatment.
- Flush synchronously on turn completion/interrupt so no buffered tail is lost; background (non-foreground) conversations can flush on a slower timer.
- Existing ingestion/concurrency tests (`stores/__tests__/chat.ingestion.test.ts` etc.) must pass — add fake-timer coverage for the buffered path.

**Acceptance**
- Harness shows reactivity flushes per second capped at frame rate during a fast stream; no dropped/reordered parts; interrupting mid-stream leaves the message complete.
