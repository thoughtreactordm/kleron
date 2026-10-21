---
taskId: 01M4XM3V31J3AQ6WHTWF4H3QHH
title: ripgrep search service
status: in-review
priority: medium
labels:
  - explorer
  - search
  - main-process
  - packaging
workstream: WS29
workstreamId: WS29-4
order: 13
created: '2026-10-14T16:32:18.527Z'
updated: '2026-10-21T20:09:08.729Z'
---
Spec: [[spec-explorer-overhaul]] (D6).

Add the content-search backend for Find in Files.

- Dependency: `@vscode/ripgrep`. Add the `asarUnpack` entry for its binary and resolve the path through the WS22 platform layer (`resolveExecutable`-style). Test the packaged tree from `/tmp`, not in place (see the asar false-pass memory). Check all three platforms' binaries in the electron-builder config.
- Main-process search service plus IPC: `search:start({ query, isRegex, caseSensitive, wholeWord, include[], exclude[], maxResults })` → `searchId`. Results stream as batched events (`search:results` with file, line, column, preview text and match ranges), then `search:done({ truncated, stats })`. Add `search:cancel(searchId)`. A newer search from the same window cancels the older one (same pattern as `ProseConfigService.search`).
- Searches every **available** workspace root (`rootBindings()`), respecting `.gitignore` (ripgrep's default). Include hidden files except `.git`, behind a setting if needed. Use `--json` parsing with line framing, not brace framing (see the stream-json memory).
- Cap preview line length and total results (`explorer.search.maxResults`, lite tier).
- Kill the child process on window close and app quit.

Tests: JSON parsing, cancellation, the include/exclude glob mapping.
