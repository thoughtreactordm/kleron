---
taskId: 01KXXP7RRN7A9TBP63SDW9FDT7
title: LM-16 · Remote cloud CLI research spike (claude --bg / codex cloud)
status: in-progress
priority: medium
labels:
  - research
  - remote
workstream: WS13
workstreamId: WS13-3
effort: medium
order: 2
created: '2026-07-19T17:19:31.604Z'
updated: '2026-07-23T22:05:50.685Z'
---
**Phase 6 — Remote (do early; de-risks LM-17/18).**

**Intent:** Confirm *current* cloud CLI flags in a throwaway harness before coding the cloud executors.

**Verify:**
- Claude — `claude --bg "<prompt>"` returns a session id; poll via `claude agents` / `/tasks`; retrieve result (may open a draft PR).
- Codex — `codex cloud` launch → `codex cloud list` (poll) → `codex cloud apply <task-id>` (pull diff local).
- Document quota windows (Plus ~10–60 tasks / 5h; Pro 5×) and confirm both map to an async **dispatch→poll→apply** contract.

**Output:** short findings wiki doc + a `RemoteExecContract` note feeding the `Executor` interface.

**AC:** documented, reproducible dispatch+apply for ≥1 brand.

⚠ do NOT cross-copy flags between brands (per CLAUDE.md / memory).
