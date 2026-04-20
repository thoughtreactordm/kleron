---
phase: 01-complete-phase-29
plan: '08'
subsystem: terminal
tags: [bug-fix, terminal-tabs, pty, carriage-return, ui]
dependency_graph:
  requires: [01-01, 01-02, 01-03, 01-04, 01-05, 01-06]
  provides: [correct-terminal-tab-titles]
  affects: [TerminalPanel.vue, terminalTitleParser.ts]
tech_stack:
  added: []
  patterns: [PTY carriage-return collapse, UTabs label suppression]
key_files:
  modified:
    - src/renderer/src/utils/terminalTitleParser.ts
    - src/renderer/src/components/TerminalPanel.vue
decisions:
  - "Collapse \\r overwrites by splitting each line on \\r and taking the last segment — simulates PTY cursor-rewind without regex look-ahead"
  - "Set label: '' on regular tabItems so UTabs renders no built-in label span; #leading slot owns title rendering exclusively"
metrics:
  duration: '90s'
  completed_date: '2026-03-19'
  tasks_completed: 2
  tasks_total: 2
  files_modified: 2
---

# Phase 01 Plan 08: Terminal Tab Title Bugs Summary

**One-liner:** Fixed PTY \\r-fragmentation in parseTabTitle and UTabs double-label rendering so all 16 heuristic patterns fire correctly and each tab title renders exactly once.

---

## Tasks Completed

| Task | Description                                               | Commit  |
| ---- | --------------------------------------------------------- | ------- |
| 1    | Collapse bare \\r overwrites in parseTabTitle             | 82b21e5 |
| 2    | Remove duplicate label from tabItems in TerminalPanel.vue | 8263d15 |

---

## What Was Built

### Bug A — Carriage-Return Fragmentation (terminalTitleParser.ts)

PowerShell PTY emits bare `\r` (carriage return without newline) to overwrite prompt characters in-place. The cumulative `outputBuffer` passed to `parseTabTitle` contained these raw `\r` sequences. `stripAnsi` only removes ANSI escape codes; it does not collapse carriage-return overwrites. As a result, multi-character command names like "docker" or "cargo" were fragmented across cursor positions — only short 3-letter names like "git" and "npm" happened to survive as coherent strings.

Fix: after `stripAnsi`, split the cleaned output on `\n`, then for each line split on `\r` and take the last segment (the final overwrite wins). Rejoin on `\n` before slicing the 2000-char recent window. All 16 heuristic patterns now match against coherent, unfragmented text.

### Bug B — Double Title Rendering (TerminalPanel.vue)

`tabItems` computed set `label: tab.title` on each tab entry. UTabs renders the `label` field as its own span inside the tab button. The `#leading` slot independently renders `getTab(item.value)?.title` via a `<span>`. Both paths fired simultaneously, showing the title twice.

Fix: set `label: ''` for regular tab entries. UTabs renders no built-in label span. The `#leading` slot remains the sole rendering path for the title text. The fallback `item.label` in `getTab(item.value)?.title ?? item.label` now safely evaluates to `''` if the tab is not found, but `getTab` always finds a valid tab for real tab IDs.

---

## Deviations from Plan

None — plan executed exactly as written.

---

## Self-Check: PASSED

- FOUND: src/renderer/src/utils/terminalTitleParser.ts
- FOUND: src/renderer/src/components/TerminalPanel.vue
- FOUND: commit 82b21e5
- FOUND: commit 8263d15
