---
taskId: 01KXXPB92SNXBMFCDG5H85MQH7
title: 'LM-17 · ClaudeCloudExecutor (claude --bg, async)'
status: in-progress
priority: medium
labels:
  - executors
  - main
  - remote
workstream: WS13
workstreamId: WS13-15
dependsOn:
  - 01KXXP8C7CK2YASGZWCZ5CN9XK
  - 01KXXP7RRN7A9TBP63SDW9FDT7
  - 01KXXP9RDFD50Q9QRQV3088CA9
effort: high
order: 0
created: '2026-07-19T17:21:26.616Z'
updated: '2026-07-24T13:47:09.596Z'
---
**Phase 6 — Remote (main). Subscription-backed Claude cloud.**

**Intent:** Dispatch a Task node to a Claude background/cloud agent on the user's Max subscription (not metered API).

**Touch:** `src/main/services/loop/executors/ClaudeCloudExecutor.ts` implementing `Executor`.

**Pattern (from LM-16):** `dispatch` = `claude --bg "<prompt>"` → capture session id as `ExecHandle`; `poll` via `claude agents` / `/tasks`; on done, retrieve result / apply diff (may open a draft PR). Surfaces `awaiting-remote` to the runtime (LM-09 polls, doesn't block).

**AC:** a cloud-set Task node dispatches, the run enters `awaiting-remote`, poll completes, result applies locally.

⚠ Claude flags only — do NOT copy Codex flags (per memory).
