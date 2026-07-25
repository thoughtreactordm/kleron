---
taskId: 01KVBXZAD76G1W9X2C23T01P4T
title: In-stream per-edit diff slices (harness-grade streaming diffs)
status: in-progress
priority: medium
labels:
  - chat-ux
  - diff
  - kra
  - enhancement
workstream: WS10
workstreamId: WS10-7
dependsOn:
  - 01KVBV0BVMNKRSTPHV3KZ1MG1B
order: 0
created: '2026-06-17T23:16:59.942Z'
updated: '2026-07-25T20:19:10.648Z'
---
## Goal

Render a compact diff **per edit, inline, as the agent works** — the way Claude Code / most harnesses do — in addition to the end-of-turn aggregate diff card. Slices = the agent's step-by-step narrative; the final card = net working-tree truth.

## Implemented

- `src/shared/editSliceDiff.ts` — builds unified-diff slices from `edit_file`/`Edit`/`MultiEdit`/`write_file`/`Write` toolInput.
- `attachWriteFileBeforeSnapshot` in `coreTools.ts` — HTTP `write_file` captures prior body (or `null` for new files) into `before_content` before the StreamEvent emits.
- `useMessageSegments` promotes file-edit tool-uses with enough input into `diff-slice` segments (not chips); consecutive file-edits are not collapsed.
- `ChatDiffCard` gains `variant: 'slice' | 'summary'` — summary header is **Net changes** with a Net badge; slices show the file path.
- End-of-turn aggregate card kept (WS2-14) and clearly labeled as net.

## Acceptance

- [x] Editing via an HTTP-agentic agent shows a per-edit diff slice inline as each edit lands.
- [x] Claude native path shows the same slices (same `agent:file-edit` event + Edit old/new_string).
- [x] End-of-turn aggregate card still renders and is clearly distinguished as net changes.

## Verify

- `npm run lint && npm run typecheck` — clean.
- Unit tests: `editSliceDiff.test.ts`, `attachWriteFileBeforeSnapshot` in `coreTools.test.ts`.
- **GUI:** HTTP agent `edit_file`/`write_file` → inline slices; Claude Edit → slices; end-of-turn card shows Net badge.

## Context

Spun out of WS2-11 verification + the WS2-14 diff-card bug fix. Branch: `0.9/ws10-7-inline-diff-slices`.
