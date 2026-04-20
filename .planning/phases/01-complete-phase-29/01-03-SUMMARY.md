---
phase: '01'
plan: '03'
subsystem: terminal
tags: [terminal, pane, split, settings, ui]
requires: []
provides: [terminal-pane-store, terminal-pane-group, terminal-padding-setting]
affects: [TerminalPanel, App.vue, terminal-store, settings-schema]
tech-stack:
  added: []
  patterns: [pane-aware-store, css-wrapper-padding]
key-files:
  created:
    - src/renderer/src/components/TerminalPaneGroup.vue
  modified:
    - src/shared/settings/schema.ts
    - src/renderer/src/types/terminal.ts
    - src/renderer/src/stores/terminal.ts
    - src/renderer/src/components/TerminalPanel.vue
    - src/renderer/src/components/TerminalTab.vue
    - src/renderer/src/views/Settings.vue
    - src/renderer/src/App.vue
    - src/renderer/src/reviewBridgeHandler.ts
    - src/renderer/src/composables/useReviewBridge.ts
    - src/renderer/src/components/Timeline.vue
    - src/renderer/src/utils/stdoutParser.ts
key-decisions:
  - CSS wrapper div for terminal padding instead of xterm ITerminalOptions.padding (not in xterm 5.3.0 types)
  - TerminalPane flatMap allTabs getter as compat shim for all existing consumers
  - TerminalPanel emits close-pane; TerminalPaneGroup owns panel close
requirements-completed: [TERM-01, TERM-02, TERM-03]
duration: '9 min'
completed: '2026-03-19T20:39:37Z'
---

# Phase 01 Plan 03: Terminal Padding, Pane Store Refactor, and Split UI Summary

`terminal.padding` setting added to schema (default 4, min 0, max 32), applied via CSS wrapper div on TerminalTab with ResizeObserver-driven fit(). Terminal store fully refactored from flat tabs to pane-aware model (panes[]/activePaneId) with allTabs/activeTabId compat getters; all 8 consumers updated. TerminalPaneGroup.vue created with shared header, split button (max 3 panes), drag handles, and pane-width equalization.

**Duration:** 9 min | **Tasks:** 7 | **Files:** 12

## Tasks Completed

1. **03.1** — `terminal.padding` key added to SettingsSchema, SETTINGS_DEFAULTS (4), SETTINGS_METADATA (min 0, max 32)
2. **03.2** — Terminal Padding number input added to Settings.vue terminal/Behavior section
3. **03.3** — TerminalTab.vue: CSS wrapper padding reactive to `terminal.padding`, fit-on-show watchers for activeTabId and isTerminalPanelOpen
4. **03.4** — TerminalPane type added, terminal store refactored to panes model, all consumers migrated to allTabs
5. **03.5** — TerminalPanel.vue refactored to single-pane component accepting paneId prop, emits close-pane
6. **03.6** — TerminalPaneGroup.vue created with split UI, drag-resize, pane lifecycle
7. **03.7** — App.vue swapped TerminalPanel → TerminalPaneGroup

## Deviations from Plan

**[Rule 3 - Blocking] xterm 5.3.0 missing ITerminalOptions.padding** — Found during: Task 03.3 (build) | Issue: `padding` not in `ITerminalOptions` type for xterm 5.3.0 | Fix: CSS padding on outer wrapper div; inner div holds xterm; ResizeObserver automatically triggers fit() when padding changes — functionally equivalent | Files modified: TerminalTab.vue | Verification: `npm run build` passes | Commit hash: bae3880

**Total deviations:** 1 auto-fixed. **Impact:** None — CSS wrapper achieves identical visual and behavioral result.

## Issues Encountered

None

## Next

Ready for Plan 04: Terminal Tab Naming

## Self-Check: PASSED

- src/renderer/src/components/TerminalPaneGroup.vue exists ✓
- git log --grep="01-03" returns 8 commits ✓
