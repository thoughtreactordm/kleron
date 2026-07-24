---
taskId: 01KXXPBDXPGFJDFJ6JET6DXKEY
title: 'LM-18 · CodexCloudExecutor (codex cloud, async)'
status: in-progress
priority: medium
labels:
  - executors
  - main
  - remote
workstream: WS13
workstreamId: WS13-16
dependsOn:
  - 01KXXP8C7CK2YASGZWCZ5CN9XK
  - 01KXXP7RRN7A9TBP63SDW9FDT7
  - 01KXXP9RDFD50Q9QRQV3088CA9
effort: high
order: 1
created: '2026-07-19T17:21:31.574Z'
updated: '2026-07-24T14:40:06.302Z'
---
**Phase 6 — Remote (main). Subscription-backed Codex cloud.**

**Intent:** Dispatch a Task node to Codex cloud on a ChatGPT Plus/Pro subscription.

**Touch:** `src/main/services/loop/executors/CodexCloudExecutor.ts` implementing `Executor`.

**Pattern (from LM-16):** `dispatch` = `codex cloud` launch → task-id as `ExecHandle`; `poll` via `codex cloud list`; apply via `codex cloud apply <task-id>`. Handle quota windows (Plus ~10–60 tasks/5h, Pro 5×) — on exhaustion route to a guard `notify`.

**AC:** a cloud-set Task node dispatches → polls → applies; quota exhaustion surfaces cleanly rather than hanging.

⚠ Codex flags only — do NOT copy Claude flags (per memory).
