---
phase: 02-stream-parser-worktree-foundation-ws-a-ws-b
plan: 06
subsystem: renderer/stream-parser, renderer/worktree-ui
tags: [bug-fix, stream-parsing, worktree-ui, collapsible]
dependency_graph:
  requires: []
  provides: [stream-events-in-timeline, compact-worktree-ctas, collapsible-worktree-section]
  affects: [timeline-event-flow, worktree-ui]
tech_stack:
  added: []
  patterns:
    [
      UCollapsible-trigger-auto-toggle,
      icon-only-buttons-with-tooltips,
      stream_event-envelope-unwrapping
    ]
key_files:
  created: []
  modified:
    - src/renderer/src/composables/useKickoff.ts
    - src/renderer/src/utils/stdoutParser.ts
    - src/renderer/src/components/WorktreeRow.vue
    - src/renderer/src/components/WorktreeSection.vue
decisions:
  - 'Remove --verbose from DEFAULT_HEADLESS_FLAGS — it corrupted stream-json output with human-readable text; fixed in parallel by 02-07 agent (already present in HEAD)'
  - 'stream_event envelope unwrapping via recursive processStreamEvent call before switch — Claude CLI wraps events; fixed in parallel by 02-07 agent (already present in HEAD)'
  - 'UCollapsible auto-toggles via CollapsibleTrigger(as-child) wrapping default slot — manual @click caused double-toggle canceling each interaction'
  - 'Icon-only variant=soft buttons in WorktreeRow replace text links with pipe separators — compact and visually row-consistent'
metrics:
  duration: '~8 minutes'
  completed: '2026-03-21'
  tasks_completed: 3
  files_modified: 4
---

# Phase 2 Plan 06: Gap Closure — Stream Parser + Worktree UI Summary

**One-liner:** Fixed stream-json corruption (--verbose removal + stream_event envelope unwrapping), compact icon-only CTA buttons with tooltips, and UCollapsible double-toggle bug in worktree section.

## Tasks Completed

| Task | Name                                                                   | Commit                                    | Files                          |
| ---- | ---------------------------------------------------------------------- | ----------------------------------------- | ------------------------------ |
| 1    | Fix stream-json parsing (--verbose + envelope unwrapping + parse warn) | Already in HEAD (8d0537b via 02-07 agent) | useKickoff.ts, stdoutParser.ts |
| 2    | Fix WorktreeRow CTA button styling                                     | 2ec5416                                   | WorktreeRow.vue                |
| 3    | Fix WorktreeSection collapsible behavior                               | 98e5323                                   | WorktreeSection.vue            |

## What Was Built

### Task 1 — Stream-JSON Parsing Fixes (already applied in HEAD)

Three compounding bugs prevented stream events from appearing in the timeline:

1. **`--verbose` in DEFAULT_HEADLESS_FLAGS** caused Claude CLI to interleave human-readable text with JSON lines, causing `JSON.parse` failures on non-JSON lines.
2. **Missing `stream_event` envelope unwrapping** — Claude CLI wraps events as `{"type":"stream_event","event":{...}}`. The switch hit the `default: return null` case.
3. **Silent JSON parse failures** — catch block swallowed errors without logging.

All three were already applied to HEAD by the parallel `fix(02-07)` agent before this plan ran.

### Task 2 — Compact WorktreeRow CTA Buttons

Replaced the pipe-separated text links (`"Review Changes" | "Merge Branch" | "Discard"`) with icon-only `variant="soft" size="2xs"` buttons:

- `i-lucide-eye` — Review Changes (primary)
- `i-lucide-git-merge` — Merge Branch (primary)
- `i-lucide-trash-2` — Discard (error)

Each wrapped in `UTooltip` for accessibility. Flex container with `gap-0.5 ml-1` keeps buttons compact and offset from the status badge.

### Task 3 — WorktreeSection Collapsible Fix

Root cause: `UCollapsible` in Nuxt UI v4 (backed by Reka UI `CollapsibleRoot`) wraps the default slot in `CollapsibleTrigger` with `as-child`. Clicking the trigger auto-toggles open state. The manual `@click="isOpen = !isOpen"` on the `<button>` caused a double-toggle (toggle → untoggle = no net change).

Fix: Remove the manual `@click` handler. `v-model:open` binding is correct and works as-is; `UCollapsible` manages the toggle internally.

## Deviations from Plan

### Auto-fixed Issues

None.

### Parallel Agent Pre-application

**Task 1 changes were already in HEAD** before this plan ran. The `fix(02-07)` commit (8d0537b) included the `--verbose` removal, `stream_event` envelope unwrapping, and `console.warn` logging as part of its broader fix scope. This plan correctly identified and verified these changes exist, then proceeded to Tasks 2 and 3 which were genuinely pending.

## Decisions Made

| Decision                                        | Rationale                                                                                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| UCollapsible auto-toggles on default slot click | Confirmed by reading Collapsible.vue source — default slot is wrapped in CollapsibleTrigger(as-child); manual toggle was redundant and canceling |
| Icon-only buttons over text labels              | Saves horizontal space in the row; UTooltip provides accessible labels                                                                           |
| variant="soft" over variant="link"              | Subtle filled background reads as actionable; "link" style looked unfinished in the row context                                                  |

## Known Stubs

None — all CTA buttons emit events (`review`, `merge`, `discard`) which are wired in the parent `Timeline.vue` via `@review`, `@merge`, `@discard` handlers.

## Self-Check: PASSED

- [x] WorktreeRow.vue modified — icon buttons confirmed at lines 18-27
- [x] WorktreeSection.vue modified — `@click="isOpen = !isOpen"` removed, confirmed via grep
- [x] useKickoff.ts — `--verbose` absent from DEFAULT_HEADLESS_FLAGS (already in HEAD)
- [x] stdoutParser.ts — `stream_event` unwrapping at lines 76-81 (already in HEAD)
- [x] Task 2 commit: 2ec5416
- [x] Task 3 commit: 98e5323
- [x] TypeScript: no errors in target files
