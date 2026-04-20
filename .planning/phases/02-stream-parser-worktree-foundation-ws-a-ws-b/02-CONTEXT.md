# Phase 2: Stream Parser & Worktree Foundation - Context

**Gathered:** 2026-03-19
**Status:** Ready for planning

<domain>
## Phase Boundary

Build two infrastructure layers that have no upstream dependencies:

**WS-A — Stream Parser:** Extend the existing `stdoutParser.ts` to parse Claude's `--output-format stream-json` output into a richer set of discrete timeline event types (thinking blocks, file edits, shell commands, cost data). Update `Timeline.vue` and the type system to render and store these new event types.

**WS-B — Worktree Service:** A main-process `WorktreeService` that creates, lists, merges, and cleans up git worktrees per agent run. Surface active worktrees inline in the Timeline panel (Active Worktrees section). Wire the merge/discard flow through the existing ReviewView.

Orchestration protocol, agent registry, MCP server, and SDK orchestrator are all out of scope — those build on top of what Phase 2 delivers.

</domain>

<decisions>
## Implementation Decisions

### Stream Parser — New Event Types

- Add `agent:thinking` as a distinct `TimelineEventType`. Thinking blocks surface in the timeline with a truncated preview (~150 chars). Visually distinct icon/color from `agent:output`.
- Split tool uses into three types: `agent:tool-use` (general tools, read operations, etc.), `agent:file-edit` (Write, Edit, MultiEdit tools), and `agent:shell-cmd` (Bash/shell execution tools). Each gets its own icon and color in `Timeline.vue`.
- Cost and token data from the stream-json `result` event (`total_cost_usd`, input/output token counts) are captured on the `agent:complete` event in Phase 2. No new cost-display UI in Phase 2 — Phase 6 reads what's already stored.
- The existing filter chips (All / Running / Complete / Error) are **not** expanded in Phase 2. New event types get distinct icons/colors but no new filter chips. Fine-grained filtering waits until Phase 3 when parallel agents make it useful.

### Stream Parser — Event Schema

- `TimelineEvent` gains an optional `worktreeId` field alongside the existing `terminalId`. Events from a worktree-backed terminal carry both IDs, enabling worktree-scoped filtering without a schema migration in Phase 3.
- `agent:complete` gains optional `costUsd?: number` and `inputTokens?: number`, `outputTokens?: number` fields populated from the `result` stream event.

### Timeline Persistence

- Timeline history persists **across app restarts**, scoped **per project**.
- Storage: `electron-store` keyed by project path. Same IPC pattern (`store:get/set`) as Insights saved views — no new I/O primitives.
- Capped at the **last N complete agent run sessions** per project (Claude picks a sensible default, e.g. 50 runs). Prevents unbounded growth.
- On project open, the stored event history for that project is loaded into the timeline store.

### Worktree Visibility — Active Worktrees Section

- A collapsible **"Active Worktrees"** section lives at the **top of the Timeline panel**, above the filter chips. Expanded by default.
- Each row shows: worktree branch name, agent label (e.g. "claude", "cursor"), and status (running / done / error).
- **Clicking a worktree row** filters the timeline event list below to show only events with a matching `worktreeId`. Clicking again (or selecting "All") clears the filter.
- Worktrees disappear from this section **immediately** when cleaned up (merged or discarded). The timeline event history below still tells the full story.

### Merge / Discard Flow

- **Review**: "Review" action on a done worktree reuses the existing `ReviewView` (diff tabs), sourced from the worktree branch diff vs. current branch. No new view created — ReviewView just needs a `worktreeId` context to know which branch to diff.
- **Merge**: `git merge <worktree-branch>` into the current branch (standard merge, not rebase or squash). History is preserved.
- **Cleanup**: Automatic after a successful merge — app runs `git worktree remove` and deletes the worktree branch. Discard requires a **confirmation dialog** (destroys unmerged agent work) and then triggers the same cleanup.
- **Merge conflicts**: Toast notification with clear message ("Merge conflicts detected — resolve manually"), merge is aborted, worktree stays in place. User resolves via terminal. Phase 3 can add guided conflict resolution.

### Claude's Discretion

- Default run cap for timeline persistence (suggest ~50 runs)
- Exact `worktreeId` naming scheme (e.g. `wt-<timestamp>-<short-hash>`)
- Icon and color choices for `agent:thinking`, `agent:file-edit`, `agent:shell-cmd`
- Tool name → event type mapping (which tool names count as file-edit vs. shell-cmd vs. general tool-use)
- Exact prompt/token field names to extract from stream-json `result` event

</decisions>

<canonical_refs>

## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Stream Parser (WS-A)

- `src/renderer/src/utils/stdoutParser.ts` — Existing parser to extend. Handles auto-mode JSON lines and confirm-mode regex heuristics. Phase 2 adds thinking/file-edit/shell-cmd parsing here.
- `src/renderer/src/types/timeline.ts` — `TimelineEventType`, `TimelineEvent`, `TimelineFilter`. All new event types added here.
- `src/renderer/src/stores/timeline.ts` — Timeline Pinia store. Phase 2 adds persistence (load on project open, save on event append), worktreeId-based filtering, and cost fields on `agent:complete`.
- `src/renderer/src/components/Timeline.vue` — Current card-based rendering. Phase 2 adds Active Worktrees section and new event type rendering.

### Worktree Service (WS-B)

- `src/main/git/gitService.ts` — `simple-git` initialization per project. `WorktreeService.ts` will sit alongside this in `src/main/git/` or `src/main/services/`.
- `src/main/ipc/gitHandlers.ts` — Existing git IPC handlers. Worktree IPC channels (create, list, merge, discard) registered here or in a new `worktreeHandlers.ts`.
- `src/preload/index.ts` + `src/preload/index.d.ts` — Preload bridge; worktree IPC entries added here.
- `src/renderer/src/composables/useKickoff.ts` — Agent dispatch composable. Phase 2 wires it to create a worktree before spawning the terminal tab, passing the worktree path as `cwd`.
- `src/renderer/src/views/ReviewView.vue` — Existing diff review view. Phase 2 extends it to accept a `worktreeId` context for sourcing the diff from a worktree branch.

### Persistence Pattern

- `src/main/ipc/storeHandlers.ts` — `store:get/set` IPC pattern used by Insights saved views. Timeline persistence follows this same pattern.
- `src/main/store/index.ts` — `electron-store` instance. Timeline history stored here keyed by project path.

### Settings & Architecture

- `CLAUDE.md` (project root) — Architecture constraints: Electron IPC boundary enforced (worktree management in main process, renderer surfaces state only); no Docker/separate servers; settings consumers use `useSettingsStore`.

</canonical_refs>

<code_context>

## Existing Code Insights

### Reusable Assets

- `stdoutParser.ts`: Already handles newline-delimited JSON buffering per terminal, `processStreamEvent()` switch on `event.type`. Phase 2 extends the switch with `thinking` block extraction and tool-name-based event type routing.
- `useTimelineStore`: `addEvent()` action is the single write path — Phase 2 adds persistence side-effect here. `filteredEvents` getter extended for `worktreeId` filtering.
- `Timeline.vue`: Card-based rendering with `eventIcon()` and `eventIconClass()` switches — easy to extend for new types. Active Worktrees section added above the filter chips row.
- `gitService.ts`: `simple-git` instance available via `getGit()`. `simple-git` has `worktree` API support; `WorktreeService` wraps this.
- `useKickoff.ts`: Spawns terminal tabs with `cwd`, `shell`, `agentId`, `command`. Phase 2 inserts worktree creation before `terminalStore.openTab()` and passes the worktree path as `cwd`.
- `electron-store` via `store:get/set`: Established pattern — used for Insights saved views. Timeline persistence keyed by project path follows this exactly.

### Established Patterns

- **IPC**: `src/main/services/` for service classes, `src/main/ipc/` for handler registration, preload bridge in `src/preload/`. `WorktreeService` follows this.
- **Pinia stores**: Options API style (`defineStore('name', { state, getters, actions })`).
- **IPC boundary**: All git/worktree operations in main process; renderer receives state updates via IPC events or store hydration on project open.
- **Terminal tab**: `terminalStore.openTab({ cwd, shell, agentId, command, ... })` — Phase 2 adds `worktreeId` to `TerminalTab` so the parser can attach it to events.

### Integration Points

- `useKickoff.ts`: Worktree creation inserted before terminal spawn. Worktree path becomes terminal `cwd`. `worktreeId` stored on the tab.
- `stdoutParser.ts`: `tab.worktreeId` passed through to `timelineStore.addEvent()` for all events from that terminal.
- `Timeline.vue` / `useTimelineStore`: Active Worktrees section driven by a new `worktreesStore` (or worktree state in timeline store). Worktree-click sets a `activeWorktreeFilter` that overrides the type-based filter.
- `ReviewView.vue`: Receives worktree branch context to diff against current branch instead of HEAD.

</code_context>

<specifics>
## Specific Ideas

- Active Worktrees section is collapsible (expanded by default) — compact header row with an expand/collapse toggle when collapsed. Prevents it from eating too much Timeline panel height with several running agents.
- Worktree naming: keep it short and recognizable — branch name should encode something about the run (e.g. `wt/<timestamp>` or `wt/<spec-name>-<short-id>`). Claude picks the exact scheme.
- Merge conflict toast should include a "Open Terminal" quick action to jump to a terminal in the worktree directory.

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within Phase 2 scope. Agent registry (Phase 3), fine-grained timeline filters per agent (Phase 3), and guided conflict resolution UI (Phase 3+) were noted as natural next-phase extensions.

</deferred>

---

_Phase: 02-stream-parser-worktree-foundation-ws-a-ws-b_
_Context gathered: 2026-03-19_
