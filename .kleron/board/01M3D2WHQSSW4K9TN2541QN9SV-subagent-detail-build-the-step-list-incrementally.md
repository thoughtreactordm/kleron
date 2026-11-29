---
taskId: 01M3D2WHQSSW4K9TN2541QN9SV
title: >-
  subagent detail: build the step list incrementally instead of rebuilding it
  per appended step
status: in-review
priority: medium
labels:
  - renderer
  - performance
  - subagents
workstream: WS25
workstreamId: WS25-19
order: 4
created: '2026-09-25T20:07:41.035Z'
updated: '2026-11-29T19:58:21.331Z'
---
**A running subagent's Activity list is rebuilt and re-grouped from scratch every time a step arrives, which is quadratic over the subagent's life.**

Review finding S3 (`docs/plans/review-stephen-contributions-2026-09-25.md`), only partly addressed by WS25-11: the list now keys on the call id, but the rebuild remains.

## Measured

About **290 µs per appended step at 500 steps** (review benchmark `stepitems`, `docs/plans/bench/`). The cost applies only while the card, drawer or modal is expanded or open.

## Where

`src/renderer/src/components/chat/SubagentDetail.vue`: `stepItems` computed (~line 183) walks every step and re-groups tool-use/result pairs on each change; `visibleStepItems` (~254) slices it.

## Work

- Keep a cache of already-built items keyed by step index or call id, and on each change only process steps past the last processed index. Finalize a tool-use item when its matching result arrives.
- Reset the cache when the task changes, or when the steps array shrinks (the store's batch trim removes 100 from the front once the list passes 600, so indexes shift; key on call id, not index).
- Keep the output identical: same `StepRenderItem` shape and grouping, and the same `MAX_VISIBLE_ACTIVITY` capping.

## Test

- Unit: feed steps one at a time and assert the final `stepItems` equals the full-rebuild result, including after a front trim.
- Benchmark: re-run the `stepitems` bench and expect roughly constant cost per append.
