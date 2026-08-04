---
taskId: 01KYTG7K3BCTFFD222MBSZZY3W
title: Inline diff cards never render for Codex or Cursor edits
status: todo
priority: high
labels:
  - main
  - adapters
  - codex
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
updated: '2026-07-30T21:52:32.874Z'
---
**Agent:** _tbd_ (effort: medium) · ChatGPT and Cursor edits show as bare chips; only Claude gets the inline diff.

**Goal:** A file edit renders as an inline diff slice regardless of which brand made it.

### Root cause — two independent bugs, both verified

**1. Codex throws the diff away at the parser.** `CodexParserService.ts:384-390` handles a `file_change` item by emitting one `agent:file-edit` per path with `toolInput: { file_path: fp }` — the `changes` array (which carries the actual change payload) is dropped on this branch and only survives on the no-paths fallback at `:392-398` as a truncated `JSON.stringify(changes).slice(0, 500)`.

**2. Cursor's edit tools aren't recognised as edits at all.** `StreamParserService.ts:17` — `const FILE_EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])`. Those are **Claude's** tool names. Cursor's tool frames go through `extractCursorToolName(tc)` (`:815`), and any name outside that set is classified `agent:tool-use`, not `agent:file-edit`. Cursor args come from `extractCursorToolArgs` (`:917-925`), which returns whatever nested `args` object it finds — shape unverified.

**Why that kills the card:** `buildEditSliceDiff(toolName, toolInput)` (`shared/editSliceDiff.ts:147`) is the only thing that promotes a tool-use into a `diff-slice` segment (`useMessageSegments.ts:120-125`). It returns `null` unless the input carries `old_string`/`oldString` + `new_string`/`newString`, or an `edits[]` array, or `content` (with `before_content`, or a tool name that looks like a write — `:184`). `{ file_path: fp }` satisfies none of them, so `buildEditSliceDiff` returns `null` and the part falls through to a plain chip.

**Not affected:** the end-of-turn **summary** diff card. `injectDiffCard` (`stores/chat.ts:1895`, called at `:1097`) builds from `gitDiffPatch(baselineSha, cwd)` — git-based and brand-agnostic. Confirm it actually fires for these brands; if it does, the visible gap is only the mid-stream slices (WS10-7), which narrows the fix.

### Scope
- **Codex**: carry the real change payload through. Inspect Codex's `file_change.changes` shape against the live CLI (it is likely a unified diff or a before/after pair) and emit a `toolInput` `buildEditSliceDiff` can consume. If it is a unified diff, add a patch branch to `editSliceDiff.ts` rather than fabricating fake `old_string`/`new_string` — `EditSliceFile` is already patch-shaped (`wrapPatch`).
- **Cursor**: capture the real edit tool names from a live `stream-json` log and extend the classification. Replace the single Claude-shaped `FILE_EDIT_TOOLS` set with per-brand sets (or a normalizing predicate) — a flat union will misclassify a same-named tool from another brand. Then map the args to the keys `buildEditSliceDiff` reads.
- Prefer normalizing at the **parser** boundary so `editSliceDiff.ts` stays brand-agnostic; add cases to `editSliceDiff.ts` only for genuinely new *payload shapes* (e.g. unified-diff input), not for brand names.
- Unit tests in `src/main/services/__tests__/` for both parsers, from **captured real frames**, not hand-written guesses. Keep them electron-free ([[vitest-no-electron-stub]]).

### Verify
- Ask Codex to edit a file → inline diff slice with correct +/- lines. Same for a create and a multi-file change.
- Same with Cursor.
- Claude's diff slices are byte-for-byte unchanged (regression — this is the risky half).
- End-of-turn summary diff card still appears for all three.
- `npm run lint && npm run typecheck && npm run test:run`.

### Lifecycle / sign-off
Related to WS11. Independent of the `ask_user` card despite both being "CLI parsing hardening" — different files, can run in parallel. Branch `ws16/diff-parity-codex-cursor`. Push → in-review.
