---
phase: 02-stream-parser-worktree-foundation-ws-a-ws-b
plan: '01'
subsystem: ui
tags: [timeline, stream-parser, types, typescript, worktree]

# Dependency graph
requires:
  - phase: 01-complete-phase-29
    provides: existing stdoutParser.ts, timeline types, terminal types that this plan extends

provides:
  - Extended TimelineEventType union with agent:thinking, agent:file-edit, agent:shell-cmd
  - worktreeId, costUsd, inputTokens, outputTokens optional fields on TimelineEvent
  - worktreeId optional field on TerminalTab
  - New WorktreeInfo interface and WorktreeStatus type in renderer types
  - Extended stdoutParser routing thinking blocks, file-edit tools, shell-cmd tools
  - Multi-block assistant event support via ParsedEventResult[] return type
  - Cost/token extraction from result events flowing into timeline events

affects:
  - 02-02 (WorktreeService uses WorktreeInfo types and TerminalTab.worktreeId)
  - 02-03 and beyond (timeline store, Timeline.vue consume new event types)

# Tech tracking
tech-stack:
  added: []
  patterns:
    - 'FILE_EDIT_TOOLS / SHELL_CMD_TOOLS Set constants for tool name → event type routing'
    - 'ParsedEventResult[] array return type to support multi-block assistant messages'
    - 'Spread conditional fields (...(x != null && { field: x })) for optional event fields'

key-files:
  created:
    - src/renderer/src/types/worktree.ts
  modified:
    - src/renderer/src/types/timeline.ts
    - src/renderer/src/types/terminal.ts
    - src/renderer/src/utils/stdoutParser.ts

key-decisions:
  - "FILE_EDIT_TOOLS = Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']); SHELL_CMD_TOOLS = Set(['Bash']) — all others fall through to agent:tool-use"
  - 'processStreamEvent returns ParsedEventResult | ParsedEventResult[] | null to support multiple content blocks per assistant event'
  - 'extractAssistantText removed — no longer needed as the new block-iteration handles text extraction inline'
  - 'Token counts accessed from event.usage.input_tokens / event.usage.output_tokens per Anthropic API convention (not top-level fields)'

patterns-established:
  - 'Tool name routing via Set membership check before falling through to agent:tool-use default'
  - 'Conditional spread for optional timeline event fields (costUsd, inputTokens, outputTokens)'
  - 'worktreeId flows from TerminalTab to every timeline event emitted from that tab'

requirements-completed: [TMLN-01, TMLN-03]

# Metrics
duration: 5min
completed: 2026-03-20
---

# Phase 02 Plan 01: Stream Parser & Type Foundation Summary

**TimelineEventType union extended with agent:thinking/file-edit/shell-cmd, stdoutParser overhauled to route Claude stream-json content blocks into discrete typed events with cost/token extraction**

## Performance

- **Duration:** 5 min
- **Started:** 2026-03-20T22:54:34Z
- **Completed:** 2026-03-20T22:59:45Z
- **Tasks:** 2
- **Files modified:** 4 (3 modified, 1 created)

## Accomplishments

- Extended `TimelineEventType` union with three new members: `agent:thinking`, `agent:file-edit`, `agent:shell-cmd`
- Added `worktreeId`, `costUsd`, `inputTokens`, `outputTokens` optional fields to `TimelineEvent`
- Added `worktreeId` optional field to `TerminalTab` so worktree context flows through to events
- Created `src/renderer/src/types/worktree.ts` with `WorktreeInfo` interface and `WorktreeStatus` type for renderer-side worktree state
- Overhauled `processStreamEvent` to iterate `message.content` blocks and emit discrete typed events per block
- Defined `FILE_EDIT_TOOLS` and `SHELL_CMD_TOOLS` sets for deterministic tool name routing
- Changed return type to `ParsedEventResult | ParsedEventResult[] | null` and updated call site to handle arrays
- Extracted cost and token data from `result` stream events, attaching them to `agent:complete` events

## Task Commits

Each task was committed atomically:

1. **Task 1: Extend timeline/terminal types and create worktree types** - `403e02a` (feat)
2. **Task 2: Extend stdoutParser for thinking, file-edit, shell-cmd, and cost data** - `e5d568d` (feat)

**Plan metadata:** (docs commit follows)

## Files Created/Modified

- `src/renderer/src/types/timeline.ts` — Added agent:thinking, agent:file-edit, agent:shell-cmd to union; added worktreeId, costUsd, inputTokens, outputTokens to TimelineEvent
- `src/renderer/src/types/terminal.ts` — Added worktreeId optional field to TerminalTab interface
- `src/renderer/src/types/worktree.ts` — New file; WorktreeInfo interface and WorktreeStatus type for renderer worktree state
- `src/renderer/src/utils/stdoutParser.ts` — Full overhaul: FILE_EDIT_TOOLS/SHELL_CMD_TOOLS sets, formatToolMessage helper, ParsedEventResult type, multi-block assistant parsing, cost/token result extraction, array-aware call site

## Decisions Made

- Used `Set` for tool name membership checks (`FILE_EDIT_TOOLS`, `SHELL_CMD_TOOLS`) for O(1) lookup — Write, Edit, MultiEdit, NotebookEdit → file-edit; Bash → shell-cmd; everything else → tool-use
- Removed `extractAssistantText` helper — the new block iteration approach supersedes it and avoids the old single-text extraction that dropped thinking and tool_use blocks
- Token counts accessed via `event.usage.input_tokens` / `event.usage.output_tokens` (nested under `usage`, not top-level) per Anthropic API convention
- Renderer-side `worktree.ts` types created separately from `src/main/git/WorktreeService.ts` (which already existed from a parallel agent) — renderer type mirrors the shape but lives in renderer types per IPC boundary rules

## Deviations from Plan

None — plan executed exactly as written. The main process `WorktreeService.ts` was already present (created by another parallel agent working on plan 02-02), but this did not affect this plan's scope which is renderer-only type definitions and stdoutParser.

## Issues Encountered

- `npm run typecheck` cannot be run in the bash shell environment because `tsc` is not on the PATH (Windows PATH is not available in bash). Used direct `node .../typescript/bin/tsc` to verify the type files compile cleanly. The three modified type files compile without errors when checked in isolation. Pre-existing errors in `electron-store` types and unrelated files (reviewBridgeHandler, app.ts) exist independently of this plan's changes.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- All new event types (`agent:thinking`, `agent:file-edit`, `agent:shell-cmd`) are typed and ready for the timeline store and Timeline.vue to consume
- `worktreeId` field is wired from `TerminalTab` through `stdoutParser` to `timelineStore.addEvent` — all events from worktree-backed terminals carry the worktree context automatically
- Cost and token data from agent runs will flow into `agent:complete` events, ready for display in Phase 6 (cost tracking)
- Renderer `WorktreeInfo` type is ready for `useWorktreesStore` to use in plans 02-03+

---

_Phase: 02-stream-parser-worktree-foundation-ws-a-ws-b_
_Completed: 2026-03-20_
