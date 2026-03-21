---
status: complete
phase: 02-stream-parser-worktree-foundation-ws-a-ws-b
source: [02-01-SUMMARY.md, 02-02-SUMMARY.md, 02-03-SUMMARY.md, 02-04-SUMMARY.md, 02-05-SUMMARY.md]
started: 2026-03-20T23:55:00Z
updated: 2026-03-21T00:10:00Z
---

## Current Test

[testing complete]

## Tests

### 1. Active Worktrees section visible
expected: The Timeline panel shows an "Active Worktrees" section above the filter chips. When no agent is running, it should display "No active worktrees" or an empty state. The section should be collapsible.
result: issue
reported: "visible, not collapsible"
severity: minor

### 2. Worktree creation on agent kickoff
expected: Starting an agent run (via Spec or Chat auto mode) creates a git worktree. The worktree appears in the Active Worktrees section with a "Running" status badge. You can verify with `git worktree list` in a terminal.
result: pass

### 3. Timeline event type icons
expected: While an agent runs, timeline events show distinct icons: brain icon for thinking blocks, file-edit icon for file writes, terminal-square icon for shell commands, wrench icon for other tool calls.
result: issue
reported: "none of those messages show. only started and finished"
severity: major

### 4. Thinking events styling
expected: Thinking block events in the timeline render with italic monospace text, visually distinct from other event types.
result: skipped
reason: Blocked by test 3 failure — no thinking events exist to style

### 5. Worktree status transitions on agent complete
expected: After an agent finishes (terminal exits), the worktree status changes from "Running" to "Done" in the Active Worktrees section.
result: pass

### 6. Worktree CTAs on done status
expected: When a worktree is in "Done" status, three action buttons appear on the worktree row: "Review Changes", "Merge Branch", and "Discard".
result: issue
reported: "yes but they are too large and ugly as sin"
severity: cosmetic

### 7. Worktree diff review
expected: Clicking "Review Changes" on a done worktree navigates to the ReviewView and shows file diffs from the worktree's branch compared to the base branch.
result: issue
reported: "no, i just get a no changes to review toast"
severity: major

### 8. Worktree merge flow
expected: Clicking "Merge Branch" on a done worktree merges the branch into the current branch. On success, a toast says "Worktree merged and cleaned up" and the worktree disappears from the list. `git worktree list` no longer shows it.
result: issue
reported: "it appears to - but nothing is merged"
severity: major

### 9. Worktree discard flow
expected: Clicking "Discard" on a done worktree shows a confirmation modal with the branch name. Clicking "Discard worktree" removes the worktree and branch. A toast confirms and the worktree disappears from the list.
result: pass

### 10. Worktree filter
expected: Clicking a worktree row in the Active Worktrees section filters the timeline to show only events from that worktree. Other events are hidden.
result: pass

### 11. Worktree filter indicator
expected: When a worktree filter is active, an indicator appears (between the Active Worktrees section and filter chips) showing which worktree is filtered, with a clear/X button to remove the filter.
result: pass

### 12. Timeline persistence across restarts
expected: After an agent run completes, close and reopen the app (or close and reopen the project). The timeline should show historical events from the previous session.
result: issue
reported: "did not persist a full close and app restart"
severity: major

## Summary

total: 12
passed: 5
issues: 5
pending: 0
skipped: 1
blocked: 0

## Gaps

- truth: "Active Worktrees section should be collapsible"
  status: failed
  reason: "User reported: visible, not collapsible"
  severity: minor
  test: 1
  root_cause: ""
  artifacts: []
  missing: []
  debug_session: ""

- truth: "Agent output streams are parsed in real-time and discrete timeline events (tool calls, file edits, shell commands, thinking blocks) appear in the timeline panel as an agent runs"
  status: failed
  reason: "User reported: none of those messages show. only started and finished"
  severity: major
  test: 3
  root_cause: ""
  artifacts: []
  missing: []
  debug_session: ""

- truth: "Worktree CTA buttons should be appropriately sized and visually consistent"
  status: failed
  reason: "User reported: yes but they are too large and ugly as sin"
  severity: cosmetic
  test: 6
  root_cause: ""
  artifacts: []
  missing: []
  debug_session: ""

- truth: "Clicking Review Changes opens ReviewView with file diffs from the worktree branch"
  status: failed
  reason: "User reported: no, i just get a no changes to review toast"
  severity: major
  test: 7
  root_cause: ""
  artifacts: []
  missing: []
  debug_session: ""

- truth: "Merge Branch merges the worktree branch into current branch"
  status: failed
  reason: "User reported: it appears to - but nothing is merged"
  severity: major
  test: 8
  root_cause: ""
  artifacts: []
  missing: []
  debug_session: ""

- truth: "Timeline session history persists so the user can scroll back through completed agent runs after the session"
  status: failed
  reason: "User reported: did not persist a full close and app restart"
  severity: major
  test: 12
  root_cause: ""
  artifacts: []
  missing: []
  debug_session: ""
