---
phase: 02-stream-parser-worktree-foundation-ws-a-ws-b
plan: "03"
subsystem: ui
tags: [pinia, vue3, electron-store, timeline, worktrees, persistence]

# Dependency graph
requires:
  - phase: 02-01
    provides: TimelineEvent types, WorktreeInfo types, timeline store base, worktree type definitions

provides:
  - useTimelineStore with persistence (loadPersistedHistory/persistCurrentRun via electron-store)
  - useTimelineStore with activeWorktreeFilter state and setActiveWorktreeFilter action
  - useTimelineStore with agent:thinking, agent:file-edit, agent:shell-cmd in RUNNING_TYPES
  - useWorktreesStore with add, updateStatus, remove, clearAll actions and activeWorktrees, count, byId getters

affects:
  - 02-04-PLAN (Timeline.vue Active Worktrees section uses useWorktreesStore)
  - 02-05-PLAN (timeline persistence called from project open/close lifecycle)

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Timeline persistence keyed by project path using window.api.storeGet/storeSet — same pattern as Insights saved views"
    - "worktreeId filter as override dimension — active worktree filter replaces type filter entirely when set"
    - "Persistence capped at MAX_PERSISTED_RUNS (50) using shift() to remove oldest sessions"

key-files:
  created:
    - src/renderer/src/stores/worktrees.ts
  modified:
    - src/renderer/src/stores/timeline.ts

key-decisions:
  - "Worktree filter overrides type filter entirely — when activeWorktreeFilter is set, type chips are ignored; this keeps the logic simple and the UX clear for single-worktree scoping"
  - "Timeline persistence stored as TimelineRunSession[] (array of run sessions), each carrying its events; flatMap on load gives a flat event list matching existing store shape"
  - "clearPersistedHistory() resets both events and activeWorktreeFilter — project close should leave the timeline in a clean state"

patterns-established:
  - "Options API Pinia store pattern (defineStore with state/getters/actions object) — matches existing stores in project"
  - "Non-fatal persistence: loadPersistedHistory and persistCurrentRun wrap window.api calls in try/catch, errors silently start fresh — persistence failure must never break the timeline"

requirements-completed: [TMLN-04, WTREE-02]

# Metrics
duration: 3min
completed: 2026-03-20
---

# Phase 2 Plan 03: Stores Persistence & Worktrees Summary

**useTimelineStore extended with electron-store persistence (50-run cap, project-scoped), worktreeId filter override, and 3 new RUNNING_TYPES; new useWorktreesStore for active worktree lifecycle management**

## Performance

- **Duration:** ~3 min
- **Started:** 2026-03-20T23:01:49Z
- **Completed:** 2026-03-20T23:07:26Z
- **Tasks:** 2
- **Files modified:** 2

## Accomplishments

- Timeline store gains persistence across app restarts: `loadPersistedHistory(projectPath)` loads on project open, `persistCurrentRun(terminalId, agentLabel, worktreeId?)` saves on agent complete, capped at 50 sessions
- Timeline store gains worktree-scoped view: `activeWorktreeFilter` state + `setActiveWorktreeFilter()` action override the type filter when set, enabling one-click worktree event scoping
- `agent:thinking`, `agent:file-edit`, `agent:shell-cmd` added to RUNNING_TYPES so new event types from Plan 01's parser appear in the Running filter chip
- New `useWorktreesStore` provides reactive state for active worktrees with `add`, `updateStatus`, `remove`, `clearAll` actions and `activeWorktrees`, `count`, `byId` getters — drives Active Worktrees UI in Plan 04

## Task Commits

Each task was committed atomically:

1. **Task 1: Extend useTimelineStore with persistence, worktreeId filter, and new event type arrays** - `aebb606` (feat)
2. **Task 2: Create useWorktreesStore for worktree lifecycle management** - `dddf2ab` (feat)

## Files Created/Modified

- `src/renderer/src/stores/timeline.ts` - Added persistence actions (loadPersistedHistory, persistCurrentRun), activeWorktreeFilter state and setter, clearPersistedHistory, new event types in RUNNING_TYPES
- `src/renderer/src/stores/worktrees.ts` - New Pinia store: WorktreeInfo[] state, add/updateStatus/remove/clearAll actions, activeWorktrees/count/byId getters

## Decisions Made

- Worktree filter is an "override" dimension: when `activeWorktreeFilter` is set, the type filter chips have no effect — the list shows only events for that worktree. Simpler mental model than stacking filters.
- `TimelineRunSession` interface encapsulates a complete agent run session for persistence. On load, `flatMap(s => s.events)` reconstructs the flat event array the store already expects.
- Persistence failures are non-fatal in both directions — both `loadPersistedHistory` and `persistCurrentRun` swallow errors silently. Timeline is a visibility layer; a storage hiccup must never crash the UI.

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Plan 04 (Timeline.vue Active Worktrees section) can now read `useWorktreesStore` for live worktree rows
- Plan 05 (project open/close lifecycle wiring) can call `timelineStore.loadPersistedHistory(projectPath)` and `timelineStore.persistCurrentRun(...)` at the appropriate IPC events
- TypeScript errors shown by tsconfig.web.json are pre-existing issues in node_modules (electron-store/type-fest lib target mismatch) — not caused by this plan

---

*Phase: 02-stream-parser-worktree-foundation-ws-a-ws-b*
*Completed: 2026-03-20*
