---
phase: 02-stream-parser-worktree-foundation-ws-a-ws-b
plan: '05'
subsystem: ui
tags: [worktree, kickoff, review, timeline-persistence, terminal, vue-composable]

# Dependency graph
requires:
  - phase: 02-stream-parser-worktree-foundation-ws-a-ws-b
    plan: '02'
    provides: WorktreeService IPC (worktreeCreate, worktreeGetDiff)
  - phase: 02-stream-parser-worktree-foundation-ws-a-ws-b
    plan: '03'
    provides: useWorktreesStore, useTimelineStore with persistence
  - phase: 02-stream-parser-worktree-foundation-ws-a-ws-b
    plan: '04'
    provides: WorktreeSection/Row UI with review/merge/discard CTAs

provides:
  - Worktree creation wired into useKickoff (auto mode creates worktree before agent spawn)
  - Terminal exit handler triggers worktree status update and timeline run persistence
  - Timeline history loads from electron-store on project open
  - Worktree branch diff review populates ReviewView via worktreeGetDiff IPC
  - Full worktree lifecycle closed: create -> run -> complete -> review -> merge/discard

affects:
  - phase-03 (orchestration will extend kickoff flow for parallel agent dispatch)
  - phase-03 (agent registry will track worktreeId per agent)

# Tech tracking
tech-stack:
  added: []
  patterns:
    - 'Worktree creation as pre-spawn step in kickoff with graceful fallback to project root on failure'
    - 'Terminal exit handler as integration point for cross-store side effects (worktree status + timeline persistence)'
    - 'Timeline history loaded eagerly on project open via loadPersistedHistory'

key-files:
  created: []
  modified:
    - src/renderer/src/composables/useKickoff.ts
    - src/renderer/src/stores/terminal.ts
    - src/renderer/src/components/Timeline.vue
    - src/renderer/src/App.vue

key-decisions:
  - 'Worktree creation uses temp UUID then updates terminalId after openTab returns actual tab ID'
  - 'Worktree failure is non-fatal — agent falls back to running in project root with warning toast'
  - 'handleWorktreeReview fetches diff via worktreeGetDiff and populates review store tabs inline'

patterns-established:
  - 'Pre-spawn infrastructure pattern: create resources before terminal spawn, attach IDs to tab'
  - 'Exit handler side-effect pattern: terminal store exit triggers worktree + timeline stores'

requirements-completed: [WTREE-01, WTREE-03, TMLN-04]

# Metrics
duration: 25min
completed: 2026-03-20
---

# Phase 02 Plan 05: Kickoff Integration + Worktree Lifecycle Wiring Summary

**Agent kickoff creates worktrees before spawn, terminal exit triggers status updates and persistence, ReviewView loads worktree branch diffs via IPC**

## Performance

- **Duration:** ~25 min (across checkpoint pause)
- **Started:** 2026-03-20T23:12:00Z
- **Completed:** 2026-03-20T23:42:36Z
- **Tasks:** 3 (2 implementation + 1 verification checkpoint)
- **Files modified:** 4

## Accomplishments

- Wired worktree creation into useKickoff so auto-mode agent runs get isolated worktrees with graceful fallback
- Terminal exit handler now updates worktree status (done/error) and persists timeline runs to electron-store
- Timeline history loads from electron-store on project open via App.vue watcher
- Worktree branch diff review populates the review store and navigates to ReviewView
- Full lifecycle loop closed: kickoff -> worktree create -> agent run -> exit -> status update -> persist -> review/merge/discard

## Task Commits

Each task was committed atomically:

1. **Task 1: Wire worktree creation into useKickoff and terminal exit handling** - `6a9a7a8` (feat)
2. **Task 2: Extend ReviewView for worktree branch diff review** - `53f5bb0` (feat)
3. **Fix: Resolve type errors in Timeline toast action and unused import** - `cb8e269` (fix)
4. **Task 3: Verify full worktree lifecycle and timeline rendering** - checkpoint approved by user

## Files Created/Modified

- `src/renderer/src/composables/useKickoff.ts` - Added worktree creation before terminal spawn, worktreeId on tab, worktreesStore.add()
- `src/renderer/src/stores/terminal.ts` - Terminal exit handler triggers worktree status update and timeline persistence
- `src/renderer/src/components/Timeline.vue` - handleWorktreeReview fetches diff via worktreeGetDiff, populates review tabs
- `src/renderer/src/App.vue` - Loads persisted timeline history on project open

## Decisions Made

- Used temp UUID for terminal ID during worktree creation, then updated to actual tab ID after openTab — avoids coupling worktree creation to terminal store internals
- Worktree creation failure is non-fatal with warning toast — ensures agents can still run even if worktree setup fails
- handleWorktreeReview wires directly into review store inline rather than routing through a separate service layer — keeps the integration simple and co-located with the UI trigger

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Fixed type errors in Timeline toast action and unused import**

- **Found during:** After Task 2
- **Issue:** Timeline.vue toast.add() call used incorrect `actions` format; unused `useReviewStore` import in useKickoff.ts
- **Fix:** Corrected toast action format, removed unused import
- **Files modified:** src/renderer/src/components/Timeline.vue, src/renderer/src/composables/useKickoff.ts
- **Verification:** `npx tsc --noEmit` passes clean
- **Committed in:** cb8e269

---

**Total deviations:** 1 auto-fixed (1 bug fix)
**Impact on plan:** Minor type correction required for clean build. No scope creep.

## Issues Encountered

None beyond the type error fixed above.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Phase 02 (Stream Parser & Worktree Foundation) is now complete with all 5 plans executed
- Full infrastructure layer ready: stream parsing, worktree management, timeline persistence, UI rendering, kickoff integration
- Phase 03 (Agent Registry & Orchestration Protocol) can build on this foundation for parallel agent dispatch and orchestration

## Self-Check: PASSED

All files verified present. All commit hashes verified in git log.

---

_Phase: 02-stream-parser-worktree-foundation-ws-a-ws-b_
_Completed: 2026-03-20_
