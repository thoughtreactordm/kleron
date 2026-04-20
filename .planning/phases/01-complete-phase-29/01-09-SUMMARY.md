---
phase: 01-complete-phase-29
plan: 09
subsystem: ui
tags: [vue, insights, ollama, popover]

# Dependency graph
requires:
  - phase: 01-complete-phase-29
    provides: InsightsPopover.vue, insightsStore with savedViews and activate/saveView actions
provides:
  - InsightsPopover with correct save UI visibility and no auto-close on runQuery
affects: [insights-mode, file-explorer]

# Tech tracking
tech-stack:
  added: []
  patterns:
    [
      Use savedViews.some() membership check rather than name sentinel for distinguishing saved vs unsaved views
    ]

key-files:
  created: []
  modified:
    - src/renderer/src/components/InsightsPopover.vue

key-decisions:
  - 'Replace __unsaved prefix sentinel with savedViews.some(v => v.name === activeView.name) for isSaved computed — more reliable regardless of what Ollama returns'
  - "Remove emit('update:modelValue', false) from runQuery so popover stays open after a query, allowing the user to reach the save-as UI"

patterns-established:
  - 'isSaved computed pattern: derive saved state from store membership check, not from name format sentinel'

requirements-completed: [INSG-01, INSG-02]

# Metrics
duration: 2min
completed: 2026-03-19
---

# Phase 01 Plan 09: Insights Save UI Fix Summary

**Removed popover auto-close from runQuery and replaced \_\_unsaved sentinel with savedViews.some() membership check so save-as UI is reliably reachable after any Ollama query.**

## Performance

- **Duration:** 2 min
- **Started:** 2026-03-19T23:18:13Z
- **Completed:** 2026-03-19T23:20:05Z
- **Tasks:** 1
- **Files modified:** 1

## Accomplishments

- Popover now stays open after running an Insights query, exposing the save-as input
- Save-as input correctly appears for any activeView not yet in savedViews (regardless of name format)
- Activating a previously saved view from the list no longer shows the save-as input

## Task Commits

Each task was committed atomically:

1. **Task 1: Remove auto-close and fix save UI condition in InsightsPopover.vue** - `53fdb99` (fix)

**Plan metadata:** (docs commit follows)

## Files Created/Modified

- `src/renderer/src/components/InsightsPopover.vue` - Removed auto-close emit, added isSaved computed, fixed v-if template condition

## Decisions Made

- Used `savedViews.some(v => v.name === activeView.name)` as the reliable membership check rather than `!name.startsWith('__unsaved')`, which assumed Ollama would always return the sentinel fallback name when in fact it typically returns a real descriptive name.

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Insights save flow is now fully functional: run query → popover stays open → enter name → Save → view persists and appears in Saved Views list
- All Phase 2.9 plans (01-01 through 01-09) are now complete
- Phase 2.9 gap closures are done; project is ready to advance to Phase 2 (Stream Parser & Worktree Foundation)

---

_Phase: 01-complete-phase-29_
_Completed: 2026-03-19_
