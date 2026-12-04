---
taskId: 01M8JR10XGBK4EVPG5K9K0636E
title: >-
  Headless check runner + output parsers (exit, tsc, eslint, vitest/jest) +
  digest
status: in-review
priority: high
labels:
  - v1
  - local-ci
workstream: WS43
workstreamId: WS43-7
dependsOn:
  - 01M8JR0BXHFEX45998Z0K82P5A
order: 2
created: '2026-11-29T04:11:49.038Z'
updated: '2026-12-04T14:37:27.403Z'
---
Spec: [[spec-spec-to-ship]] §v1 F, Runner and Parsers (K25, K27, K46).

Run a project's checks without a terminal, and turn their output into a short digest.

- Add `src/main/services/checks/`. It runs the checks for a stage in a given directory (a card worktree or the checkout), using plain `child_process` (no pty) through the WS22 platform layer (`resolveExecutable`, login-shell PATH).
- One run per directory at a time, and a new request cancels the running one. Checks run in file order and stop at the first `blocking: "hard"` failure. Timeouts kill the process tree.
- Each run is a record: id, directory, card, stage, per-check result, and timings. Output is buffered in memory, with a capped tail persisted in per-project SQLite beside the task-worktree bindings.
- Parsers:
  - `exit`: exit code plus the tail.
  - `tsc`: the `file(line,col): error TS…` lines.
  - `eslint`: the stylish and JSON formats.
  - `vitest`/`jest`: JSON reporters, giving the failed test names and the first assertion message.
  - Unknown or failed parsing gets a cheap delegate summary of the tail (`DelegateJobService`, read-digest).
- The digest is about 40 lines at most. The model never sees raw output.
- A run on the shared main checkout carries the label "includes uncommitted changes outside this card" (K46).
- Tests use real fixture outputs (capture them from this repo's `npm run typecheck`, `lint` and the vitest JSON reporter).
