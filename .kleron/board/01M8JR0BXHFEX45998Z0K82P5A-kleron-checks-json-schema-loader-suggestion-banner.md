---
taskId: 01M8JR0BXHFEX45998Z0K82P5A
title: '`.kleron/checks.json`: schema, loader, suggestion banner, Verify column'
status: in-review
priority: high
labels:
  - v1
  - local-ci
workstream: WS43
workstreamId: WS43-3
dependsOn:
  - 01M8JR00RE2FBN81G9YSCPY8AH
order: 1
created: '2026-11-29T04:11:27.535Z'
updated: '2026-12-03T21:19:10.867Z'
---
Spec: [[spec-spec-to-ship]] §v1 F (K24, K45, K62, K65).

Define the project's checks file and the setup flow that creates it.

- A tracked `.kleron/checks.json`, schema v1: each check has `name`, `command`, `cwd` (default "."), `timeoutSec` (600), `parser` ("exit" | "tsc" | "eslint" | "vitest" | "jest"), `on` (default `["verify", "gate"]`) and `blocking` ("override" | "hard"). Validate it, and report a malformed file once via `notifyError`.
- A loader in main, with a watcher so edits apply without a restart.
- A suggestion banner: with no checks.json and package.json `lint`, `typecheck`/`tsc` or `test` scripts present, offer "Set up checks" with a preview of the file. Reuse Preview's script detection (`previewSupportDetection.ts`). Accepting writes the file. Fast checks get `watch`.
- The Verify column (`verify`) appears between In Progress and In Review only when checks.json exists (K45). Add it on creation, never to boards without checks.
- New settings keys go in the schema, in `metadata.ts` (tier: decide with the owner, K31) and in the Kanban settings tab.

Touches shared types and the board columns, so it serialises with WS43-1, WS43-6 and WS43-8.
