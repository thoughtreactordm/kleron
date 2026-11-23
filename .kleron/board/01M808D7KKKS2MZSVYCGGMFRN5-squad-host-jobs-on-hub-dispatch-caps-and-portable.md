---
taskId: 01M808D7KKKS2MZSVYCGGMFRN5
title: 'Squad host: jobs on Hub dispatch, caps and portable job state'
status: in-review
priority: high
labels:
  - familiar
  - squad
  - p1
workstream: WS37
workstreamId: WS37-2
dependsOn:
  - 01M808CYGFC8YYJHYAVQ4YNF87
effort: xhigh
order: 2
created: '2026-11-21T23:52:32.113Z'
updated: '2026-11-22T01:38:48.998Z'
---
[[spec-familiar-squad]] §4, §5 (R7, R13, R15, R16, R17, R26, U16, U18).

The new, small core. A job is one Hub-dispatched chat in a space, in its own worktree, running unattended.

## Do
- A `SquadHost` in main, separate from `RunEngine`. It reuses the scheduler, `worktree.ts` and `providerUsage`, and does not grow the old engine.
- Job records (§10 `Job`) live in a small new table. Each one holds a checkpoint (summary, at) that's enough to resume after a quit (R15).
- **Start:**
  - Check the caps first: domains on, concurrency, one job per Familiar, the quota reserve on the agent's subscription window, and the shared weekly allowance.
  - Then dispatch through the Hub dispatch internals (`HubChatsBackend.dispatch`) with `worktree: true` and an unattended permission mode.
  - Wake the space if it isn't live.
- **Names (R17):** `<familiar>/<ws>-<n>-<slug>` for card jobs and `<familiar>/<slug>` for others. The worktree folder mirrors the branch. A collision gets `-2`. No UUIDs.
- **The prompt:** the playbook, then the card or message, then (from P2) memory. Keep it as the **job brief**, a collapsed block at the top of the job chat (U16).
- **End:** read the outcome with `dispatchOutcome`, then store `prUrl` and cost.
- **Park and resume:**
  - On quit, jobs park and resume on the next launch.
  - Over the quota reserve or the allowance, jobs wait, with the reason recorded.
  - Squad pause and per-Familiar pause park the job at its next step (U18).
- Charge API-billed cost to the allowance.

## Done when
- A job started by hand (dev command or test seam) runs in a `vivi/…` worktree chat and ends with an outcome.
- Each cap blocks with a recorded reason.
- A quit followed by a relaunch resumes a parked job.
- Tests cover the caps and naming; the host is electron-free where the tests reach it.
