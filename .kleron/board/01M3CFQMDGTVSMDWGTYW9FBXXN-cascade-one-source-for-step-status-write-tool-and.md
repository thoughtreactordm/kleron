---
taskId: 01M3CFQMDGTVSMDWGTYW9FBXXN
title: 'cascade: one source for step-status, write-tool and step-type constants'
status: in-review
priority: medium
labels:
  - antigravity
  - cascade
  - dry
workstream: WS25
workstreamId: WS25-5
effort: low
order: 14
created: '2026-09-25T14:32:56.996Z'
updated: '2026-09-25T20:51:22.178Z'
---
**Cascade protocol constants are defined in three places, and the copies have already drifted.**

## Step status: "still in flight"

- `AntigravityCascadeProtocol.ts:132-151`: `STATUS_*` constants and `TERMINAL_STATUSES`, not exported. Anything that isn't terminal (QUEUED included) counts as in flight.
- `session.ts:57`: `IN_FLIGHT_STATUS = /RUNNING|PENDING|GENERATING|WAITING/`, used by the warm-up settle poll at `:821`. It has no QUEUED, so a queued warm-up step counts as "settled".
- `services/delegate/writeGuard.ts:125-126`: literal RUNNING and PENDING only.

## Write tools and path arguments

- `session.ts:189` `FILE_EDIT_TOOL_NAMES` (2 names) and `cascadeEditSnapshots.ts:120` `WRITE_TOOL_NAMES` (the same 2) vs `writeGuard.ts:34-42` `CASCADE_WRITE_TOOLS` (7 names). As a result, `multi_replace_file_content` and `edit_file` render as generic tool cards instead of file edits.
- Path keys: `session.ts:179` reads `path` / `file_path` / `AbsolutePath` and misses `TargetFile`. `writeGuard.ts:45-46` uses the `CASCADE_PATH_ARG` regex.
- `'CORTEX_STEP_TYPE_CODE_ACTION'` is defined at `Protocol.ts:117` and repeated as a literal at `cascadeEditSnapshots.ts:106,141` and `writeGuard.ts:123`.

## Small helpers in the same files

- `writeGuard.ts:48-55` `fromMaybeUri` duplicates `AntigravityCascadeClient.ts:390-396` `trackedWorkspaceUriToPath`.
- `writeGuard.ts:58-68` (`cascadeWriteTarget`) and `:75-86` (`findOutsideRootWrite`) repeat the same argument loop. Fold them into one `cascadeWritePaths(name, args): string[]`.

## Work

- Export `isTerminalStepStatus(status)` from `AntigravityCascadeProtocol.ts` and use it at `session.ts:821` and `writeGuard.ts:125`.
- Export one write-tool set (with a narrower "file edit" subset if the card rendering needs one), the path-argument keys, `cascadeWritePaths` and the step-type constant from `cascadeEditSnapshots.ts` or the protocol file. Import them in `session.ts` and `writeGuard.ts`.
- Reuse `trackedWorkspaceUriToPath` for `fromMaybeUri`.

## Test

- A QUEUED warm-up step does not count as settled.
- A `multi_replace_file_content` tool call is narrated as a file-edit card.
- The write guard still flags an out-of-root write for each of the 7 tool names.

## Verification

`npx vitest run src/main/adapters/antigravity src/main/services/delegate`, then `npm run lint && npm run typecheck`.

Report: findings A3, A4/D2, D3, D4.
