---
phase: 02-stream-parser-worktree-foundation-ws-a-ws-b
plan: "04"
subsystem: ui
tags: [timeline, worktree, vue-components, nuxt-ui, pinia]

# Dependency graph
requires:
  - phase: 02-stream-parser-worktree-foundation-ws-a-ws-b
    plan: "01"
    provides: TimelineEventType union with agent:thinking/file-edit/shell-cmd, WorktreeInfo type
  - phase: 02-stream-parser-worktree-foundation-ws-a-ws-b
    plan: "03"
    provides: useTimelineStore with activeWorktreeFilter, useWorktreesStore

provides:
  - WorktreeSection.vue — collapsible panel with count badge, toggles worktree filter
  - WorktreeRow.vue — branch/agent/status row with Review/Merge/Discard CTAs
  - WorktreeDiscardDialog.vue — UModal confirmation for discard action
  - Timeline.vue extended with new event type icons/colors, Active Worktrees section, worktree filter indicator, merge/discard handlers

affects:
  - 02-05 (WorktreeSection review CTA stub — navigate to /review, real wiring deferred)

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "UCollapsible with v-model:open for expand/collapse state not persisted"
    - "UModal with title prop + #body/#footer slots (not #header slot)"
    - "useToast composable used as global (no explicit import — @nuxt/ui vue-plugin provides it)"

key-files:
  created:
    - src/renderer/src/components/WorktreeSection.vue
    - src/renderer/src/components/WorktreeRow.vue
    - src/renderer/src/components/WorktreeDiscardDialog.vue
  modified:
    - src/renderer/src/components/Timeline.vue

key-decisions:
  - "UModal uses title prop and #body/#footer slots — no #header slot needed (confirmed from FileExplorer.vue pattern)"
  - "useToast not explicitly imported in Timeline.vue — relies on global provide from @nuxt/ui vue-plugin (matches FileExplorer.vue pattern)"
  - "handleWorktreeReview navigates to /review only — full review wiring deferred to Plan 05 per plan spec"

# Metrics
duration: 12min
completed: 2026-03-20T23:11:17Z
---

# Phase 02 Plan 04: Timeline UI — Worktree Components and Event Rendering Summary

**Timeline panel extended with Active Worktrees section, new event type icons/colors, and worktree filter indicator; three new components — WorktreeSection, WorktreeRow, WorktreeDiscardDialog — wire the worktrees store into the UI**

## Performance

- **Duration:** 12 min
- **Started:** 2026-03-20T22:59:00Z
- **Completed:** 2026-03-20T23:11:17Z
- **Tasks:** 2
- **Files modified:** 4 (1 modified, 3 created)

## Accomplishments

- Created `WorktreeSection.vue` — `UCollapsible` container, expanded by default, count badge, delegates to `WorktreeRow` list; exposes review/merge/discard events to parent
- Created `WorktreeRow.vue` — full-width 32px row, font-mono branch name, agent label, `UBadge` status indicator, Review Changes/Merge Branch/Discard CTAs for done worktrees; left border accent when filter active
- Created `WorktreeDiscardDialog.vue` — `UModal` with `prevent-close`, Keep Worktree (ghost) / Discard worktree (error) actions, dynamic branch name interpolation
- Extended `Timeline.vue` with:
  - `WorktreeSection` above filter chips with `@review/@merge/@discard` handlers
  - Worktree filter indicator with clear button (between section and chips)
  - `WorktreeDiscardDialog` at component bottom
  - `eventIcon()` updated: `i-lucide-brain` (thinking), `i-lucide-file-edit` (file-edit), `i-lucide-terminal-square` (shell-cmd), `i-lucide-wrench` (tool-use)
  - `eventIconClass()` updated: `text-primary` (thinking), `text-warning` (file-edit), `text-muted` for new low-signal types
  - Thinking event cards render with `italic font-mono` class
  - `handleWorktreeMerge` calls `worktreeMerge` IPC, then `worktreeDiscard` on success; toast for success/conflict/error
  - `confirmDiscard` calls `worktreeDiscard` IPC, cleans up store
  - `activeFilterBranchName` computed resolves worktree ID → branch name for filter indicator

## Task Commits

Each task was committed atomically:

1. **Task 1: Create WorktreeSection, WorktreeRow, and WorktreeDiscardDialog components** - `0d1bd5e` (feat)
2. **Task 2: Update Timeline.vue with new event types, WorktreeSection, and filter indicator** - `492a5a2` (feat)

**Note:** Plan 03 dependency (useTimelineStore and useWorktreesStore) was completed by a parallel executor prior to this plan executing. This plan consumed those stores directly.

**Plan metadata:** (docs commit follows)

## Files Created/Modified

- `src/renderer/src/components/WorktreeSection.vue` — New; UCollapsible, WorktreeRow delegation, count badge, toggle filter logic
- `src/renderer/src/components/WorktreeRow.vue` — New; UBadge status, font-mono branch, CTAs for done status
- `src/renderer/src/components/WorktreeDiscardDialog.vue` — New; UModal confirmation with prevent-close
- `src/renderer/src/components/Timeline.vue` — Modified; new event type handling, WorktreeSection integration, filter indicator, merge/discard orchestration

## Decisions Made

- Confirmed `UModal` pattern from `FileExplorer.vue`: uses `title` prop and `#body`/`#footer` slots. No `#header` slot needed.
- `useToast` is globally provided by `@nuxt/ui/vue-plugin` — no explicit import in `Timeline.vue`, matching other project components.
- `handleWorktreeReview` navigates to `/review` view only — per plan spec, full review wiring is deferred to Plan 05.

## Deviations from Plan

None — plan executed exactly as written. Plan 03 (stores) was already committed by a parallel executor agent when this plan began; the stores were available as expected.

## Known Stubs

- `handleWorktreeReview` in `Timeline.vue` navigates to `/review` but does not select a specific diff tab or wire worktree-scoped diff data — intentional stub per plan spec, documented as "Will be wired in Plan 05".

## Self-Check: PASSED

All files verified present. All task commits verified in git log.
