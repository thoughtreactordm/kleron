---
taskId: 01M4TNXQ7V4JEKGB015Z0SZX25
title: 'Agents metrics: code churn (lines added and removed) per worktree run'
status: todo
priority: low
labels:
  - agents-panel
  - analytics
  - git
workstream: WS9
workstreamId: WS9-28
dependsOn:
  - 01M4TNWWHTN24AK03CWSA687S4
order: 11
created: '2026-10-13T13:06:11.833Z'
updated: '2026-10-13T13:10:15.411Z'
---
**What an agent actually changed is the one output metric that's independent of the brand, and git already knows it.**

Today `filesChanged` is fed only by the completion handoff (`agentRuns.ts`, `ingestHandoff`), so many runs show nothing. A worktree run's branch can be diffed against its base for files changed and lines added and removed, whichever agent ran it.

## Work
- **Main side:** an IPC that returns `git diff --numstat <base>...<branch>` totals (files, `+`, `−`) for a worktree. Reuse the worktree service's base-ref handling rather than re-deriving the base. Include uncommitted changes in a live worktree (`git diff --numstat <base>` against the working tree).
- **Refresh:** on turn end and on worktree status change, debounced. Never poll. Cache the last result per worktree. A merged or discarded worktree keeps its last-known numbers on the run, persisted alongside the other run metrics.
- **Main-checkout runs:** these can't be attributed by branch, so show `—`. Note the decision on the card if you find a reliable alternative (e.g. the per-message `baselineSha` in `src/renderer/src/types/chat.ts:158`).
- **Wide table:** add a **Changes** column, e.g. `+412 −38 · 9 files`, sortable by total lines, with `filesChanged` falling back to the handoff count.

## Acceptance
- The numbers match `git diff --numstat` run by hand on a test worktree, including uncommitted edits.
- A discarded worktree's run keeps its final numbers after restart.
- Transient git failures stay quiet, following the `swallowTransient` rules in `src/shared/errorStrategy.ts`.
- Lint and typecheck pass. Ask the user to verify in their dev instance.

Origin: the Agents wide-mode metrics survey (after WS9-21).
