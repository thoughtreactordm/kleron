---
taskId: 01M0JVP4EK5NT0H90DACGRW0ZA
title: >-
  Codex file edits have no mid-stream inline diff (no diff body in --json
  stream)
status: todo
priority: medium
labels:
  - main
  - adapters
  - codex
  - chat
  - bug
workstream: WS16
workstreamId: WS16-15
effort: medium
order: 43
created: '2026-08-21T19:10:11.922Z'
updated: '2026-08-21T19:10:11.922Z'
---
Split out of WS16-13 (which shipped the Cursor half). **Codex edits still render as bare chips mid-stream** — deliberately deferred pending a scope decision.

### Verified finding (falsifies WS16-13's original premise)
WS16-13 assumed Codex's `file_change.changes` array hid a unified diff or before/after pair. **It does not.** Captured against **codex-cli 0.144.0** (`codex exec --json`), the `file_change` item is:

```json
{"type":"file_change","changes":[{"path":"/abs/path","kind":"update"}],"status":"completed"}
```

`kind` ∈ `add | update | delete`. There is **no diff body, no before/after, anywhere in the `--json` stream** — every event type was inspected (`agent_message`, `command_execution`, `file_change`, `turn.completed`, etc.). Codex applies the patch internally; it never surfaces the patch text. So `CodexParserService.ts` cannot build a faithful slice from stream data alone.

### Not broken
The **end-of-turn summary diff card** is git-based (`gitDiffPatch(baselineSha, cwd)`) and already shows Codex's full diff. The gap is only the *mid-stream* per-edit slices.

### Options (needs a call before implementing)
1. **Disk read at `item.completed`** (main-process parser reads the file). `kind:add` → faithful full-content additions slice (before=''). `kind:update`/`delete` → diff after-content against `git show HEAD:file` (non-racy, no baseline plumbing, but "before" skews if the file had uncommitted pre-turn edits).
2. **Disk read, adds only** — only new-file creates get a mid-stream slice; updates/deletes stay chips (summary card covers them). Minimal, fully faithful, no git calls.
3. **Baseline-accurate** — plumb the turn's `baselineSha` into the parser and diff each file against it. Most correct, but touches the kickoff→parser boundary.

Recommend deciding between (1) and (2). The parser is currently pure (no I/O), so any option adds file-system/git access to it — note that in review.

### Verify
- Ask Codex to edit / create / multi-file-change → mid-stream inline diff slices with correct +/- (to the fidelity of the chosen option).
- End-of-turn summary diff card unaffected.
- Cursor + Claude slices unchanged.
- `npm run lint && npm run typecheck && npm run test:run`.

Branch `ws16/diff-parity-codex`. Related WS11.
