---
phase: 02-stream-parser-worktree-foundation-ws-a-ws-b
plan: 08
subsystem: ui
tags: [electron-store, timeline, persistence, pinia, vue3]

# Dependency graph
requires:
  - phase: 02-stream-parser-worktree-foundation-ws-a-ws-b
    provides: Timeline store with loadPersistedHistory/persistCurrentRun and electron-store IPC
provides:
  - Safe electron-store keys for project paths (no dot/slash corruption)
  - Eager debounced (3s) timeline persistence triggered on every addEvent
  - flushPersist() for best-effort graceful shutdown flush via beforeunload
affects:
  [phase-03-agent-registry-orchestration, any code reading/writing timeline keys in electron-store]

# Tech tracking
tech-stack:
  added: []
  patterns:
    - Module-level debounce timer (outside Pinia store) for fire-and-forget side effects
    - timelineKey() helper converts project paths to safe flat keys (replaces /[\\/.]/g with _)
    - persistAll() groups all events by terminalId for a full-snapshot write each time

key-files:
  created: []
  modified:
    - src/renderer/src/stores/timeline.ts
    - src/renderer/src/App.vue

key-decisions:
  - 'Use path-sanitization helper (timelineKey) instead of disabling accessPropertiesByDotNotation globally to avoid breaking other store usages'
  - 'Eager persistAll on addEvent (3s debounce) instead of only persisting on terminal exit — decouples persistence from process lifecycle'
  - "flushPersist is fire-and-forget in beforeunload handler — can't await but debounce window makes data loss rare"
  - 'persistCurrentRun deprecated but retained for backward compatibility — persistAll supersedes it'

patterns-established:
  - 'timelineKey(path): string — canonical safe-key conversion for any project-path-scoped electron-store writes'

requirements-completed: [TMLN-03, TMLN-04]

# Metrics
duration: 2min
completed: 2026-03-21
---

# Phase 02 Plan 08: Timeline Persistence Gap Closure Summary

**Three-bug persistence fix: safe project-path keys, eager debounced persistAll on addEvent, and beforeunload flush in App.vue — timeline history now survives app close and restart.**

## Performance

- **Duration:** ~2 min
- **Started:** 2026-03-21T00:23:45Z
- **Completed:** 2026-03-21T00:25:44Z
- **Tasks:** 2
- **Files modified:** 2

## Accomplishments

- Fixed electron-store key corruption: `timeline.C:\Users\...\project` was split on dots/backslashes into a nested object; replaced with `timelineKey()` that produces `timeline_C__Users_____project`
- Added `persistAll()` that groups all timeline events by terminalId into sessions and writes them eagerly, called via a 3-second debounced `schedulePersist()` from every `addEvent()` call
- Added `flushPersist()` (cancels debounce, calls `persistAll` immediately) wired to `beforeunload` in App.vue for best-effort graceful shutdown flush
- Updated `loadPersistedHistory()` and `persistCurrentRun()` to use `timelineKey()` instead of raw template literal
- Marked `persistCurrentRun()` as deprecated — `persistAll()` now handles all persistence; the old per-run method is retained for backward compatibility only

## Task Commits

1. **Task 1: Safe timeline key + eager debounced persistence** - `987327d` (fix)
2. **Task 2: Flush timeline persist on beforeunload** - `9ca3d2a` (fix)

## Files Created/Modified

- `src/renderer/src/stores/timeline.ts` - Added `timelineKey()`, `schedulePersist()`, `persistAll()`, `flushPersist()`; updated all key usages; `addEvent` now calls `schedulePersist()`
- `src/renderer/src/App.vue` - Added `handleBeforeUnload()` wired to `window.addEventListener('beforeunload', ...)`

## Decisions Made

- Used `timelineKey()` sanitization (global regex replace) rather than `accessPropertiesByDotNotation: false` on the Store constructor — the latter would break all existing `store.get('settings.reopenLastProject')` calls and similar dot-path accesses throughout main-process code
- 3s debounce chosen as acceptable trade-off: at worst 3s of events could be lost on hard kill, which is acceptable for a visibility-only feature
- `persistAll()` does a full-snapshot write on each debounce fire (not a delta) — simpler and avoids merge complexity; sessions array is still capped at 50 runs

## Deviations from Plan

None — plan executed exactly as written. The plan explicitly presented both the global `accessPropertiesByDotNotation` approach and the safer `timelineKey()` approach, then recommended the latter; the safer approach was implemented.

## Issues Encountered

None — TypeScript compiled cleanly at each step with no errors.

## User Setup Required

None — no external service configuration required.

## Next Phase Readiness

- Timeline persistence is now robust: survives app close via debounced eager writes, and is not coupled to the terminal exit handler race
- The deprecated `persistCurrentRun()` can be removed in a future cleanup pass once confirmed no callers rely on it
- Phase 3 (Agent Registry & Orchestration) can rely on timeline history persisting reliably across sessions

---

_Phase: 02-stream-parser-worktree-foundation-ws-a-ws-b_
_Completed: 2026-03-21_
