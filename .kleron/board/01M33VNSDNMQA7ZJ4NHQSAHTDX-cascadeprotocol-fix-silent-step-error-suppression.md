---
taskId: 01M33VNSDNMQA7ZJ4NHQSAHTDX
title: >-
  CascadeProtocol: Fix silent step error suppression, unhandled terminal
  statuses & unsafe JSON parsing
status: in-progress
priority: high
labels:
  - antigravity
  - protocol
  - bug
  - error-handling
order: 13
created: '2026-09-22T06:08:29.613Z'
updated: '2026-09-22T06:39:00.000Z'
---
**Target File:** `src/main/adapters/antigravity/AntigravityCascadeProtocol.ts`

### Findings Covered
- [x] **F-01 (High) [Completed in 96b11d6e]:** Silent error suppression & false turn completion on failed `PLANNER_RESPONSE` steps (lines 498–530, 610–621). Handled non-DONE planner status and STOP_REASON_CLIENT_STREAM_ERROR by suppressing partial text and emitting fatal error event.
- [x] **F-02 (High) [Completed in 96b11d6e]:** Dropped terminal statuses (`STATUS_INVALID`, `STATUS_CLEARED`, `STATUS_INTERRUPTED`) (lines 143–150, 551–597). Mapped all non-DONE terminal statuses to `tool_error` events, eliminating spinning tool card leaks.
- [ ] **F-04 (High):** Unsafe `JSON.parse` cast to `Record<string, unknown>` (lines 518–526). Parsing `"null"` evaluates to `null`, crashing downstream callers (`Cannot read properties of null`). Malformed JSON is also silently swallowed into `{}`.
- [ ] **F-10 (Low):** Empty `system_message` events emitted on malformed or empty payloads (lines 459–469, 490–496).

### Proposed Fixes
1. [x] In `mapCascadeStepToEvents`, check `step.status === STATUS_ERROR` on `PLANNER_RESPONSE` and emit an `{ type: 'error', error: ... }` event (completed).
2. [x] Handle `STATUS_INVALID`, `STATUS_CLEARED`, and `STATUS_INTERRUPTED` by emitting `tool_error` with descriptive error text (completed).
3. [ ] Validate parsed tool arguments: ensure non-null object type, emit `tool_error` on malformed JSON or non-object shapes.
4. [ ] Verify non-empty sender/content before emitting `system_message`.

### Verification
- Unit test planner response with `status: 'CORTEX_STEP_STATUS_ERROR'` produces `error` event.
- Unit test tool step with `STATUS_INVALID` emits `tool_error`.
- Unit test tool call with arguments `"null"` does not crash and emits proper error.
- `npm run lint && npm run typecheck && npm run test:run`
