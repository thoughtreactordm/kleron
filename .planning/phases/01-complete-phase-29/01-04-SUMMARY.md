---
phase: "01"
plan: "04"
subsystem: terminal
tags: [terminal, tab-naming, ollama, heuristic, rename]
requires: [terminal-pane-store]
provides: [terminal-tab-naming, terminal-inline-rename]
affects: [TerminalPanel, terminal-store, terminal-types]
tech-stack:
  added: []
  patterns: [heuristic-parsing, ollama-fallback, inline-rename]
key-files:
  created:
    - src/renderer/src/utils/terminalTitleParser.ts
  modified:
    - src/renderer/src/types/terminal.ts
    - src/renderer/src/stores/terminal.ts
    - src/renderer/src/components/TerminalPanel.vue
key-decisions:
  - Ollama called via window.api.ollamaGenerate directly (composables cannot be used inside Pinia setTimeout callbacks)
  - UTabs #leading slot used for inline rename input (no per-item label slot available)
  - Ollama timer resets on each appendOutput call while on default title
requirements-completed: [TERM-04]
duration: "7 min"
completed: "2026-03-19T20:48:00Z"
---

# Phase 01 Plan 04: Terminal Tab Naming Summary

Heuristic PTY output parsing (16 command patterns) updates tab titles automatically; Ollama fallback fires after 15s with no match; double-click inline rename in UTabs #leading slot with Enter/Escape/blur handling.

**Duration:** 7 min | **Tasks:** 4 | **Files:** 4

## Deviations from Plan

None — plan executed exactly as written.

## Issues Encountered

None

## Next

Ready for Plan 06: Commit Draft with Ollama

## Self-Check: PASSED
