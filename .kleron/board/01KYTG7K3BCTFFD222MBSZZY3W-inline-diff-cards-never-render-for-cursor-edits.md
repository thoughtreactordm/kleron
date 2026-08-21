---
taskId: 01KYTG7K3BCTFFD222MBSZZY3W
title: Inline diff cards never render for Cursor edits
status: in-review
priority: high
labels:
  - main
  - adapters
  - cursor
  - chat
  - bug
workstream: WS16
workstreamId: WS16-13
workstreamDependsOn:
  - WS11
effort: medium
order: 31
created: '2026-07-30T21:52:32.874Z'
updated: '2026-08-21T19:10:30.154Z'
---
**Cursor edits showed as bare chips; only Claude got the inline diff.** Fixed. Codex split out to a separate card (its `--json` stream carries no diff body — see the follow-up card).

Branch `ws16/diff-parity-cursor` → pushed. `lint`, `typecheck`, and the new tests pass (2 unrelated pre-existing failures on main: `adapters.test.ts` cursor mcpInjection, `KanbanService.test.ts` v1 migration).

### Root cause (verified against live `cursor-agent --output-format stream-json`)
`CURSOR_TOOL_MAP` already normalizes `editToolCall→Edit` / `writeToolCall→Write` (both in `FILE_EDIT_TOOLS`), so classification wasn't the problem. The real issue: the diff payload lives on the **`completed`** frame, not `started`.
- `editToolCall.started` args: `{ path, streamContent }` — new region only, nothing to diff → `buildEditSliceDiff` returns null → chip.
- `editToolCall.completed` `result.success`: carries `beforeFullFileContent`, `afterFullFileContent`, `diffString`, `linesAdded/Removed`.

### Fix (`StreamParserService.ts`)
- Skip file-edit tools on the Cursor `started` frame (no diff data there).
- On `completed`, `extractCursorEditPayload(tc)` maps the snapshots onto `{ file_path, content: after, before_content: before ?? null }` and emits one `agent:file-edit` — reusing the existing `before_content` snapshot-diff path in `editSliceDiff.ts` (no brand-specific code added there). New files (no before snapshot) render additions-only. One file-edit event per edit; no orphan tool-result.

### Tests
`src/main/services/__tests__/StreamParserService.cursor.test.ts` — drives `AgentParser` with frames captured verbatim from `cursor-agent` (edit + create + a read control). Electron-free via a `windowBroadcast` stub ([[vitest-no-electron-stub]]); `AgentParser` is now exported for the test.

### Deferred
- **Codex** → separate card. codex-cli 0.144.0 `--json` `file_change` is only `[{path, kind}]`, no diff body anywhere in the stream. Needs disk-read or baseline plumbing in the parser; end-of-turn git summary card already covers it.

Related WS11. Awaiting review sign-off.
