---
taskId: 01M33VNSDNMQA7ZJ4NHQSAHTDX
title: >-
  CascadeProtocol: Fix silent step error suppression, unhandled terminal
  statuses & unsafe JSON parsing
status: done
priority: high
labels:
  - antigravity
  - protocol
  - bug
  - error-handling
workstream: WS21
workstreamId: WS21-1
order: 13
created: '2026-09-22T06:08:29.613Z'
updated: '2026-09-23T15:10:08.715Z'
---
**Target File:** `src/main/adapters/antigravity/AntigravityCascadeProtocol.ts`

### Findings Covered
- [x] **F-01 (High) [Completed in 96b11d6e]:** Silent error suppression & false turn completion on failed `PLANNER_RESPONSE` steps (lines 498–530, 610–621). Handled non-DONE planner status and STOP_REASON_CLIENT_STREAM_ERROR by suppressing partial text and emitting fatal error event.
- [x] **F-02 (High) [Completed in 96b11d6e]:** Dropped terminal statuses (`STATUS_INVALID`, `STATUS_CLEARED`, `STATUS_INTERRUPTED`) (lines 143–150, 551–597). Mapped all non-DONE terminal statuses to `tool_error` events, eliminating spinning tool card leaks.
- [x] **F-04 (High) [Completed in 236bfb5a]:** Unsafe `JSON.parse` cast to `Record<string, unknown>`. Parsing `"null"` evaluated to `null` and crashed `describeToolCall` (`Cannot read properties of null`). Now only a plain object is accepted; null, arrays, strings and numbers all degrade to `{}` like malformed JSON already did, and the tool call itself still flows (the server runs the tool regardless, so suppressing the call would orphan its later result).
- [x] **F-10 (Low) [Completed in 236bfb5a]:** Empty `system_message` events emitted on malformed or empty payloads. A payload with neither sender nor content emits nothing; a sender with empty content still emits, since that is a child reporting back and it still resolves its task.

### Proposed Fixes
1. [x] In `mapCascadeStepToEvents`, check `step.status === STATUS_ERROR` on `PLANNER_RESPONSE` and emit an `{ type: 'error', error: ... }` event (completed).
2. [x] Handle `STATUS_INVALID`, `STATUS_CLEARED`, and `STATUS_INTERRUPTED` by emitting `tool_error` with descriptive error text (completed).
3. [x] Validate parsed tool arguments: ensure non-null object type (completed). Deviation from the original proposal: degrades to `args: {}` rather than emitting `tool_error`. A `tool_error` would suppress the announcing `tool_call`, and the server still executes the tool — its real result step would then arrive with nothing to attach to.
4. [x] Verify non-empty sender/content before emitting `system_message` (completed).

### Verification
- Unit test planner response with `status: 'CORTEX_STEP_STATUS_ERROR'` produces `error` event.
- Unit test tool step with `STATUS_INVALID` emits `tool_error`.
- Unit test tool call with arguments `"null"` does not crash — see `cascadeProtocolHardening.test.ts`, which also covers arrays, bare strings, numbers and malformed JSON.
- `npm run lint && npm run typecheck && npm run test:run` — lint clean (9 pre-existing `v-html` warnings), typecheck clean, all 214 antigravity tests pass.
