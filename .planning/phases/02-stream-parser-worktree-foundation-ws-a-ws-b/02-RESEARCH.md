# Phase 2: Stream Parser & Worktree Foundation (WS-A + WS-B) - Research

**Researched:** 2026-03-20
**Domain:** Claude stream-json parsing, git worktree management via simple-git, Electron IPC patterns, electron-store persistence
**Confidence:** HIGH

---

<user_constraints>

## User Constraints (from CONTEXT.md)

### Locked Decisions

**Stream Parser — New Event Types**

- Add `agent:thinking` as a distinct `TimelineEventType`. Thinking blocks surface in the timeline with a truncated preview (~150 chars). Visually distinct icon/color from `agent:output`.
- Split tool uses into three types: `agent:tool-use` (general tools, read operations, etc.), `agent:file-edit` (Write, Edit, MultiEdit tools), and `agent:shell-cmd` (Bash/shell execution tools). Each gets its own icon and color in `Timeline.vue`.
- Cost and token data from the stream-json `result` event (`total_cost_usd`, input/output token counts) are captured on the `agent:complete` event in Phase 2. No new cost-display UI in Phase 2.
- The existing filter chips (All / Running / Complete / Error) are NOT expanded in Phase 2. New event types get distinct icons/colors but no new filter chips.

**Stream Parser — Event Schema**

- `TimelineEvent` gains an optional `worktreeId` field alongside the existing `terminalId`.
- `agent:complete` gains optional `costUsd?: number`, `inputTokens?: number`, `outputTokens?: number` fields from the `result` stream event.

**Timeline Persistence**

- Persists across app restarts, scoped per project.
- Storage: `electron-store` keyed by project path. Same `store:get/set` IPC pattern as Insights.
- Capped at the last N complete agent run sessions per project (default ~50 runs).
- On project open, stored event history for that project is loaded into the timeline store.

**Worktree Visibility — Active Worktrees Section**

- A collapsible "Active Worktrees" section lives at the TOP of the Timeline panel, above the filter chips. Expanded by default.
- Each row shows: worktree branch name, agent label, and status (running / done / error).
- Clicking a worktree row filters the timeline event list to events with a matching `worktreeId`. Clicking again clears the filter.
- Worktrees disappear from this section immediately when cleaned up.

**Merge / Discard Flow**

- "Review" action on a done worktree reuses existing `ReviewView` (diff tabs), sourced from the worktree branch diff vs. current branch.
- "Merge": `git merge <worktree-branch>` into current branch (standard merge).
- Cleanup: Automatic after successful merge — `git worktree remove` and delete the worktree branch. Discard requires a confirmation dialog.
- Merge conflicts: Toast notification, merge aborted, worktree stays in place. User resolves via terminal.

### Claude's Discretion

- Default run cap for timeline persistence (suggest ~50 runs)
- Exact `worktreeId` naming scheme (e.g. `wt-<timestamp>-<short-hash>`)
- Icon and color choices for `agent:thinking`, `agent:file-edit`, `agent:shell-cmd`
- Tool name → event type mapping (which tool names count as file-edit vs. shell-cmd vs. general tool-use)
- Exact prompt/token field names to extract from stream-json `result` event

### Deferred Ideas (OUT OF SCOPE)

None — discussion stayed within Phase 2 scope. Agent registry (Phase 3), fine-grained timeline filters per agent (Phase 3), and guided conflict resolution UI (Phase 3+) were noted as natural next-phase extensions.
</user_constraints>

---

<phase_requirements>

## Phase Requirements

| ID       | Description                                                                                                                             | Research Support                                                                                                                                                                                                                         |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TMLN-01  | App parses structured output from agent streams (tool calls, file edits, shell commands, thinking blocks) into discrete timeline events | Claude stream-json `assistant` event structure documented; thinking blocks are `{ type: "thinking", thinking: string, signature: string }` in `message.content`; tool_use blocks are `{ type: "tool_use", name: string, input: object }` |
| TMLN-02  | Timeline panel displays events from all running agents in a unified chronological stream                                                | Existing `useTimelineStore` / `Timeline.vue` architecture is already unified; worktreeId field enables multi-agent scoping                                                                                                               |
| TMLN-03  | Timeline distinguishes event types visually (agent activity, git events, orchestrator decisions, cost/token usage)                      | UI-SPEC.md already specifies exact icons/colors per type; new types extend existing `eventIcon()` / `eventIconClass()` switch pattern                                                                                                    |
| TMLN-04  | Timeline persists session history so past runs can be reviewed after agents complete                                                    | `electron-store` + `store:get/set` IPC pattern is established; key strategy and cap logic are straightforward                                                                                                                            |
| WTREE-01 | App creates an isolated git worktree per agent run from the main process                                                                | simple-git 3.33 has no dedicated worktree API; use `git.raw(['worktree', 'add', ...])` — confirmed pattern                                                                                                                               |
| WTREE-02 | User can see active worktrees and their associated agent in the UI                                                                      | WorktreeSection.vue + WorktreeRow.vue new components; driven by new `worktreeStore` or timeline store extension                                                                                                                          |
| WTREE-03 | User can initiate a merge or diff review from a completed worktree                                                                      | ReviewView.vue extends to accept `worktreeId` context; merge via `git.merge([branchName])`                                                                                                                                               |
| WTREE-04 | App cleans up worktrees after user merges or explicitly discards                                                                        | `git worktree remove` + branch delete via `git.raw()` + `git.branch(['-d', branchName])`                                                                                                                                                 |

</phase_requirements>

---

## Summary

Phase 2 has two independent workstreams that each extend an already-well-structured codebase. WS-A extends `stdoutParser.ts` to parse the richer Claude `--output-format stream-json` event vocabulary, adding `agent:thinking`, `agent:file-edit`, and `agent:shell-cmd` to the existing `agent:tool-use` and `agent:output` types. WS-B adds a `WorktreeService` in the main process using `simple-git`'s `raw()` method (there is no dedicated worktree API in simple-git 3.x), surfaces active worktrees in the Timeline panel, and wires the merge/discard flow through the existing `ReviewView`.

The stream-json format used by the current codebase (without `--include-partial-messages`) emits complete `assistant` events — full `message.content` arrays with all blocks resolved. This means the parser receives complete thinking blocks (`{ type: "thinking", thinking: string }`) and complete tool_use blocks (`{ type: "tool_use", name: string, input: object }`) in a single event, not as deltas. The existing `extractAssistantText` function already walks `message.content` — it just needs to branch on additional block types. The `result` event already arrives with `total_cost_usd` and `duration_ms`; token fields (`input_tokens`, `output_tokens`) are present in the message metadata.

Timeline persistence follows the established `electron-store` / `store:get/set` IPC pattern used by Insights saved views. The schema extension is additive — new fields on existing types, new store key scoped by project path. No migration needed.

**Primary recommendation:** Implement WS-A first (pure renderer-side, no IPC changes), then WS-B (requires main-process service + IPC wiring + renderer integration). Both can be planned as independent task waves since they share no implementation dependencies.

---

## Standard Stack

### Core

| Library        | Version            | Purpose                                      | Why Standard                                                                        |
| -------------- | ------------------ | -------------------------------------------- | ----------------------------------------------------------------------------------- |
| simple-git     | 3.33.0             | Git operations in main process               | Already installed; `getGit()` in `gitService.ts` is the project-wide entry point    |
| electron-store | 11.0.2             | Persistent JSON storage for timeline history | Already installed; `store:get/set` IPC pattern is established in `storeHandlers.ts` |
| Pinia          | (bundled w/ Vue 3) | Timeline and worktree state                  | Already used for all stores in the project                                          |

### Supporting

| Library         | Version | Purpose                                                  | When to Use                                         |
| --------------- | ------- | -------------------------------------------------------- | --------------------------------------------------- |
| `@nuxt/ui` v4.5 | 4.5.x   | `UCollapsible`, `UBadge`, `UModal` for new UI components | WorktreeSection, WorktreeRow, WorktreeDiscardDialog |

### Alternatives Considered

| Instead of                                | Could Use                                | Tradeoff                                                                                            |
| ----------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `simple-git.raw()` for worktrees          | `child_process.exec('git worktree ...')` | `raw()` is already the project abstraction for git operations; keeps everything in `getGit()` scope |
| `electron-store` for timeline persistence | SQLite/file per project                  | electron-store is already wired; SQLite adds complexity without benefit at Phase 2 scale            |

**Installation:** No new packages required for this phase.

---

## Architecture Patterns

### Stream-JSON Event Structure (HIGH confidence — verified against official docs)

The `--output-format stream-json` format (without `--include-partial-messages`) emits complete, resolved events per line. The `assistant` event carries:

```typescript
// Source: code.claude.com/docs + platform.claude.com extended thinking docs
{
  type: 'assistant',
  message: {
    content: Array<
      | { type: 'text'; text: string }
      | { type: 'thinking'; thinking: string; signature: string }
      | { type: 'tool_use'; name: string; input: Record<string, unknown> }
    >
  }
}
```

The `result` event carries:

```typescript
{
  type: 'result',
  total_cost_usd: number,
  duration_ms: number,
  usage?: {
    input_tokens: number,
    output_tokens: number
  }
  // Also: session_id, is_error
}
```

**Important:** Token counts are in `result.usage.input_tokens` / `result.usage.output_tokens` (the Anthropic API standard), NOT top-level fields. The existing `stdoutParser.ts` already reads `total_cost_usd` and `duration_ms` from `result` — the token fields require accessing `event.usage`.

### Tool Name → Event Type Mapping (Claude's Discretion)

Recommended mapping based on Claude Code's documented built-in tools:

```typescript
const FILE_EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
const SHELL_CMD_TOOLS = new Set(['Bash'])
// All others → 'agent:tool-use' (Read, Grep, Glob, WebSearch, mcp__*, etc.)
```

### Pattern 1: Extending `processStreamEvent` for New Block Types

```typescript
// Source: existing stdoutParser.ts pattern + verified API shape
case 'assistant': {
  const msg = event.message as { content?: unknown[] } | undefined
  if (!msg?.content) return null

  const results: ParsedEvent[] = []

  for (const block of msg.content) {
    const b = block as { type: string; text?: string; thinking?: string; name?: string; input?: Record<string, unknown> }

    if (b.type === 'thinking' && b.thinking) {
      results.push({
        type: 'agent:thinking',
        message: `Thinking: ${b.thinking.slice(0, 150)}${b.thinking.length > 150 ? '…' : ''}`
      })
    } else if (b.type === 'tool_use' && b.name) {
      const eventType = FILE_EDIT_TOOLS.has(b.name)
        ? 'agent:file-edit'
        : SHELL_CMD_TOOLS.has(b.name)
          ? 'agent:shell-cmd'
          : 'agent:tool-use'
      results.push({ type: eventType, message: formatToolMessage(b.name, b.input) })
    } else if (b.type === 'text' && b.text?.trim()) {
      results.push({ type: 'agent:output', message: b.text.trim().slice(0, 300) })
    }
  }

  return results.length > 0 ? results : null
}
```

**Note:** `processStreamEvent` currently returns a single result or null. The return type must be updated to `ParsedEvent | ParsedEvent[] | null` to support multiple blocks per `assistant` event.

### Pattern 2: WorktreeService in Main Process

```typescript
// Source: established project pattern from gitService.ts + gitHandlers.ts
// Location: src/main/git/WorktreeService.ts

import { getGit } from './gitService'
import path from 'path'

export interface WorktreeInfo {
  id: string // e.g. 'wt-1711234567890-a1b2c3'
  branch: string // e.g. 'wt/1711234567890-a1b2c3'
  path: string // absolute filesystem path
  status: 'running' | 'done' | 'error'
  agentLabel: string
  terminalId: string
  createdAt: string // ISO 8601
}

export async function createWorktree(opts: {
  projectPath: string
  agentLabel: string
  terminalId: string
}): Promise<WorktreeInfo> {
  const git = getGit()
  const timestamp = Date.now()
  const shortHash = (await git.revparse(['--short', 'HEAD'])).trim()
  const id = `wt-${timestamp}-${shortHash}`
  const branch = `wt/${timestamp}-${shortHash}`
  const wtPath = path.join(opts.projectPath, '.claude', 'worktrees', id)

  await git.raw(['worktree', 'add', '-b', branch, wtPath])
  return {
    id,
    branch,
    path: wtPath,
    status: 'running',
    agentLabel: opts.agentLabel,
    terminalId: opts.terminalId,
    createdAt: new Date().toISOString()
  }
}

export async function listWorktrees(): Promise<string> {
  return getGit().raw(['worktree', 'list', '--porcelain'])
}

export async function removeWorktree(wtPath: string, branchName: string): Promise<void> {
  const git = getGit()
  await git.raw(['worktree', 'remove', '--force', wtPath])
  await git.branch(['-D', branchName])
}
```

### Pattern 3: IPC Channel Registration

```typescript
// Source: established pattern from gitHandlers.ts / storeHandlers.ts
// Location: src/main/ipc/worktreeHandlers.ts OR append to gitHandlers.ts

ipcMain.handle('worktree:create', async (_e, opts) => WorktreeService.createWorktree(opts))
ipcMain.handle('worktree:list', async () => WorktreeService.listActiveWorktrees())
ipcMain.handle('worktree:merge', async (_e, { branchName }) => { ... })
ipcMain.handle('worktree:discard', async (_e, { id }) => { ... })
```

### Pattern 4: Timeline Persistence Key Strategy

```typescript
// Store key: `timeline.${projectPath}` (matches insights pattern `insights.${projectPath}`)
// Value: array of TimelineRunSession objects, capped at 50

interface TimelineRunSession {
  runId: string // UUID for the agent run
  terminalId: string
  worktreeId?: string
  agentLabel: string
  startedAt: string
  completedAt?: string
  events: TimelineEvent[]
}
```

**Persistence trigger:** On `agent:complete` or `agent:error`, flush the run's events to `electron-store` via `store:set`. On project open, call `store:get` and hydrate `useTimelineStore` before the first render.

### Pattern 5: `worktreeId` on `TerminalTab`

```typescript
// Extend TerminalTab in src/renderer/src/types/terminal.ts
interface TerminalTab {
  // ... existing fields ...
  worktreeId?: string // Set when the tab was opened for a worktree agent run
}
```

`stdoutParser.ts` already reads `tab.agentId` and `tab.executionMode` — add `tab.worktreeId` passthrough to `timelineStore.addEvent()`.

### Pattern 6: Worktrees Store (New)

A dedicated `useWorktreesStore` (Pinia, options API style) lives alongside `useTimelineStore`. It holds the live `WorktreeInfo[]` array. Timeline store does NOT own worktree lifecycle — the worktrees store does.

```typescript
// src/renderer/src/stores/worktrees.ts
export const useWorktreesStore = defineStore('worktrees', {
  state: () => ({
    worktrees: [] as WorktreeInfo[]
  }),
  getters: {
    activeWorktrees(state): WorktreeInfo[] {
      return state.worktrees // All until pruned on cleanup
    }
  },
  actions: {
    add(info: WorktreeInfo): void { this.worktrees.push(info) },
    updateStatus(id: string, status: WorktreeInfo['status']): void { ... },
    remove(id: string): void { this.worktrees = this.worktrees.filter(w => w.id !== id) }
  }
})
```

### Anti-Patterns to Avoid

- **Returning partial messages from processStreamEvent:** Without `--include-partial-messages`, the `assistant` event is always complete. Do not attempt delta accumulation — you'll receive full block content in one event.
- **Storing full timeline event arrays in AppStore schema defaults:** The `AppStore` defaults in `src/main/store/schema.ts` would balloon with timeline data. Keep timeline persistence as a dynamic `store:get/set` keyed value, not a typed schema field.
- **Creating worktrees in the renderer:** All filesystem and git operations must stay in the main process per the IPC boundary constraint in CLAUDE.md.
- **Using `git merge --squash` or `--rebase`:** The decision is standard merge (`git merge <branch>`) to preserve history.
- **Calling `git worktree remove` without `--force`:** If the worktree directory has any untracked files (common during agent runs), the remove fails without `--force`. Always use `--force`.

---

## Don't Hand-Roll

| Problem                  | Don't Build            | Use Instead                                                                                                                         | Why                                                      |
| ------------------------ | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Worktree path management | Custom path resolver   | `path.join(projectPath, '.claude', 'worktrees', id)` — matches Claude CLI convention                                                | Consistent with where `claude -w` would create worktrees |
| JSON line buffering      | Custom stream splitter | Existing `lineBuffers` Map in `stdoutParser.ts` already does this per-terminal                                                      | Already handles PTY chunking edge cases                  |
| Merge conflict detection | Parse git output       | Catch the thrown `simple-git` error on `git.merge()` — it throws on conflict with error message containing "Automatic merge failed" | simple-git propagates git exit codes as errors           |
| Worktree branch naming   | Custom UUID scheme     | `wt/<timestamp>-<shortHash>` — timestamp ensures ordering, short hash ties to creation point                                        | Short, sortable, debuggable                              |

---

## Common Pitfalls

### Pitfall 1: `processStreamEvent` return type mismatch

**What goes wrong:** The function currently returns a single `{ type, message }` object or null. Each `assistant` event can contain multiple content blocks (e.g., a thinking block followed by a text block followed by a tool_use block). Returning only the first match silently drops events.
**Why it happens:** The original parser was written when only `agent:output` and `agent:tool-use` were needed; one event per assistant turn was sufficient.
**How to avoid:** Change return type to `ParsedEvent | ParsedEvent[] | null`. Update the call site in `initStdoutParser` to handle arrays: `const results = processStreamEvent(parsed); if (results) { for (const r of [results].flat()) { ... } }`.
**Warning signs:** Thinking blocks appear in the output but no `agent:thinking` timeline events fire.

### Pitfall 2: Missing token fields in `result` event

**What goes wrong:** Token counts are under `event.usage.input_tokens` / `event.usage.output_tokens`, not top-level. Accessing `event.input_tokens` returns `undefined`.
**Why it happens:** The Anthropic API nests usage under a `usage` object; the existing parser correctly reads `total_cost_usd` which IS top-level on the Claude CLI `result` event but token counts follow the API convention.
**How to avoid:** Access as `(event.usage as { input_tokens?: number; output_tokens?: number } | undefined)?.input_tokens`.
**Warning signs:** `inputTokens` is always `undefined` on `agent:complete` events even when cost is captured.

### Pitfall 3: `git worktree remove` failing on Windows

**What goes wrong:** On Windows, git may refuse to remove a worktree if any files are open in another process (even the PTY). Without `--force`, it also fails if the worktree has modifications.
**Why it happens:** Windows file locking + git's safety checks.
**How to avoid:** Always pass `--force`. If removal still fails, catch the error and toast "Worktree could not be removed automatically — remove manually via terminal." Do not block the UI.
**Warning signs:** Discard or post-merge cleanup throws and the worktree row persists after the user clicks Discard.

### Pitfall 4: Timeline persistence growing unbounded across projects

**What goes wrong:** If the cap is applied per `electron-store` key but keys accumulate across many projects, total store size grows.
**Why it happens:** `electron-store` stores everything in a single JSON file. 50 runs × 200 events × ~500 bytes ≈ 5 MB per project; 20 projects ≈ 100 MB.
**How to avoid:** 50 runs is a reasonable default. Consider pruning runs older than 30 days in addition to the count cap.
**Warning signs:** App startup slows noticeably after many projects have been opened over time.

### Pitfall 5: ReviewView worktree diff loading wrong branch

**What goes wrong:** `ReviewView.vue` currently sources diffs from the review bridge (`reviewBridgeHandler.ts`) which uses `git diff HEAD` against the baseline SHA. Worktree diffs need `git diff <current-branch>...<worktree-branch>` in the worktree's git context.
**Why it happens:** The review bridge was designed for single-agent, single-branch review.
**How to avoid:** When opening review from a worktree, pass `worktreeId` to a new IPC channel (`worktree:getDiff`) that runs the diff in the main process against the worktree branch. Populate `reviewStore` directly from this result. Do NOT reuse `handleAgentTerminalExit` for worktree review.
**Warning signs:** Review tabs open but show an empty diff or diffs from the wrong branch.

### Pitfall 6: `.claude/worktrees/` directory showing as untracked in git status

**What goes wrong:** The VC panel and `git:status` calls show `.claude/worktrees/` as a new untracked directory.
**Why it happens:** The `worktrees/` directory is created by WorktreeService but not gitignored.
**How to avoid:** WorktreeService.createWorktree should ensure `.claude/worktrees/` is listed in `.gitignore` (append if not present) before creating the first worktree.
**Warning signs:** Version Control panel shows unexpected untracked files after the first worktree creation.

---

## Code Examples

### Extending processStreamEvent for thinking + multi-tool blocks

```typescript
// src/renderer/src/utils/stdoutParser.ts
type ParsedEventResult = { type: TimelineEventType; message: string }

function formatToolMessage(name: string, input: Record<string, unknown> | undefined): string {
  if (FILE_EDIT_TOOLS.has(name)) {
    const filePath = (input?.path ?? input?.file_path ?? '') as string
    return `${name}: ${filePath || 'file'}`
  }
  if (SHELL_CMD_TOOLS.has(name)) {
    const cmd = (input?.command ?? '') as string
    return `Shell: ${cmd.slice(0, 80)}${cmd.length > 80 ? '…' : ''}`
  }
  return name
}

function processStreamEvent(
  event: Record<string, unknown>
): ParsedEventResult | ParsedEventResult[] | null {
  const eventType = event.type as string | undefined
  switch (eventType) {
    case 'assistant': {
      const msg = event.message as { content?: unknown[] } | undefined
      if (!msg?.content) return null
      const results: ParsedEventResult[] = []
      for (const block of msg.content) {
        const b = block as {
          type: string
          text?: string
          thinking?: string
          name?: string
          input?: Record<string, unknown>
        }
        if (b.type === 'thinking' && b.thinking) {
          const preview = b.thinking.slice(0, 150)
          results.push({
            type: 'agent:thinking',
            message: `Thinking: ${preview}${b.thinking.length > 150 ? '…' : ''}`
          })
        } else if (b.type === 'tool_use' && b.name) {
          const evType: TimelineEventType = FILE_EDIT_TOOLS.has(b.name)
            ? 'agent:file-edit'
            : SHELL_CMD_TOOLS.has(b.name)
              ? 'agent:shell-cmd'
              : 'agent:tool-use'
          results.push({ type: evType, message: formatToolMessage(b.name, b.input) })
        } else if (b.type === 'text' && b.text?.trim()) {
          results.push({ type: 'agent:output', message: b.text.trim().slice(0, 300) })
        }
      }
      return results.length > 0 ? results : null
    }
    case 'result': {
      // existing result handling + token extraction
      const cost = event.total_cost_usd as number | undefined
      const duration = event.duration_ms as number | undefined
      const usage = event.usage as { input_tokens?: number; output_tokens?: number } | undefined
      // Return result info; caller stores cost/tokens on agent:complete
      const parts: string[] = ['Agent finished']
      if (duration != null) parts.push(`${(duration / 1000).toFixed(1)}s`)
      if (cost != null) parts.push(`$${cost.toFixed(4)}`)
      return {
        type: 'agent:complete' as TimelineEventType,
        message: parts.join(' — '),
        _cost: cost,
        _inputTokens: usage?.input_tokens,
        _outputTokens: usage?.output_tokens
      } as unknown as ParsedEventResult
    }
    // ... existing tool_call, tool_use cases for Cursor compat
  }
  return null
}
```

### git worktree raw() calls in WorktreeService

```typescript
// Source: git-scm.com/docs/git-worktree — commands verified against git 2.x docs
// simple-git 3.33 confirmed no dedicated worktree API; raw() is the correct path

// Create worktree with new branch
await git.raw(['worktree', 'add', '-b', branchName, worktreePath])

// List worktrees (porcelain format for parsing)
const raw = await git.raw(['worktree', 'list', '--porcelain'])

// Remove worktree (--force handles modified/open files on Windows)
await git.raw(['worktree', 'remove', '--force', worktreePath])

// Delete the worktree branch after removal
await git.branch(['-D', branchName])

// Merge worktree branch into current branch
await git.merge([branchName])
// Catch error: error.message includes 'Automatic merge failed' on conflict
```

### Timeline persistence load on project open

```typescript
// In useTimelineStore, action called from app store when project opens:
async loadPersistedHistory(projectPath: string): Promise<void> {
  const key = `timeline.${projectPath}`
  const sessions = (await window.api.storeGet(key)) as TimelineRunSession[] | null
  if (!sessions) return
  // Flatten sessions into events, preserving order
  const events: TimelineEvent[] = sessions.flatMap(s => s.events)
  this.events = events
}
```

---

## State of the Art

| Old Approach                                     | Current Approach                                                         | When Changed            | Impact                                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------ | ----------------------- | ------------------------------------------------------- |
| Treating `assistant` event as single text output | `message.content` is an array of typed blocks (text, thinking, tool_use) | Claude 3+ API design    | Must iterate content array, not extract text only       |
| `tool_use` as single event type                  | Split into `agent:tool-use`, `agent:file-edit`, `agent:shell-cmd`        | Phase 2 design decision | Planner must add all three to `TimelineEventType` union |
| No worktree integration in Electron              | `WorktreeService` in main process via `simple-git.raw()`                 | Phase 2                 | No third-party worktree library needed                  |

**Important note on `--include-partial-messages`:** The current codebase uses `claude -p --output-format stream-json` WITHOUT `--include-partial-messages`. In this mode, `assistant` events contain COMPLETE `message.content` arrays. The streaming delta events (`content_block_delta`, `thinking_delta`, etc.) only appear when `--include-partial-messages` is added. Phase 2 does not change the invocation flags — the parser extends within the existing non-partial mode.

---

## Validation Architecture

### Test Framework

No test framework is installed in the project. `package.json` scripts contain only `lint`, `typecheck`, `build`, `dev`, and platform build targets. There are no test files outside of `node_modules`.

| Property           | Value                                                 |
| ------------------ | ----------------------------------------------------- |
| Framework          | None installed                                        |
| Config file        | None — Wave 0 must install                            |
| Quick run command  | `npm run typecheck` (proxy until framework installed) |
| Full suite command | `npm run typecheck && npm run lint`                   |

**Recommendation:** Given the absence of a test framework and the complexity of testing PTY parsing and IPC interactions, the most practical validation for this phase is:

1. TypeScript compilation (`npm run typecheck`) as the primary automated gate
2. Manual smoke tests for worktree create/merge/discard flows
3. ESLint (`npm run lint`) as a secondary gate

### Phase Requirements → Test Map

| Req ID   | Behavior                                                                       | Test Type    | Automated Command                      | Notes                                           |
| -------- | ------------------------------------------------------------------------------ | ------------ | -------------------------------------- | ----------------------------------------------- |
| TMLN-01  | `processStreamEvent` routes thinking/file-edit/shell-cmd/text blocks correctly | unit         | `npm run typecheck` — type safety only | Full behavior needs vitest; Wave 0 gap          |
| TMLN-02  | Timeline displays all event types without runtime errors                       | manual smoke | —                                      | Vue component rendering; needs app launch       |
| TMLN-03  | Icon/color correct per event type                                              | manual smoke | —                                      | Visual; needs app launch                        |
| TMLN-04  | History survives app restart, scoped by project                                | manual smoke | —                                      | Requires actual electron-store read/write cycle |
| WTREE-01 | Worktree created with correct branch/path on kickoff                           | manual smoke | —                                      | Requires git repo + PTY spawn                   |
| WTREE-02 | Active Worktrees section renders with correct data                             | manual smoke | —                                      | Requires running worktree                       |
| WTREE-03 | Review and Merge actions work on done worktrees                                | manual smoke | —                                      | Requires completed agent run                    |
| WTREE-04 | Worktree directory and branch removed after merge/discard                      | manual smoke | —                                      | Verify via `git worktree list` in terminal      |

### Sampling Rate

- **Per task commit:** `npm run typecheck && npm run lint`
- **Per wave merge:** `npm run build` (full electron-vite build catches import/module errors)
- **Phase gate:** Full build green + manual smoke test of worktree lifecycle before `/gsd:verify-work`

### Wave 0 Gaps

- [ ] No unit test framework installed — if unit tests for `processStreamEvent` are desired, install vitest: `npm install -D vitest`
- [ ] No test fixtures for Claude stream-json output — would need to be created from real agent output

_(If adding vitest, config lives at `vitest.config.ts` alongside `electron.vite.config.ts`. Renderer-only utils like `stdoutParser.ts` can be tested without Electron context.)_

---

## Open Questions

1. **Where exactly does `worktreeId` get stored on the Worktrees store vs. the terminal tab?**
   - What we know: CONTEXT.md specifies `worktreeId` on `TimelineEvent` and on `TerminalTab`; a `useWorktreesStore` drives the Active Worktrees section.
   - What's unclear: Whether `useWorktreesStore` is a fully separate store or a sub-slice of `useTimelineStore`. CONTEXT.md says "new `worktreesStore` (or worktree state in timeline store)".
   - Recommendation: Implement as a dedicated `useWorktreesStore` — cleaner separation; timeline store already has enough responsibility.

2. **Does ReviewView need a new IPC channel for worktree diffs, or can existing `gitDiffNames` be reused?**
   - What we know: `gitDiffNames` runs `git diff --name-only <ref>` and `git diff --name-only <ref> HEAD` against the main project git. Worktree content is on a separate branch.
   - What's unclear: Whether to run the diff in the worktree's context (separate `simple-git` instance pointed at worktree path) or in the main repo context (diff main..worktree-branch).
   - Recommendation: New `worktree:getDiff` IPC channel that creates a temporary `simpleGit(worktreePath)` instance and returns file-level diffs. Avoids mutating `gitService.ts` state.

3. **Should `.gitignore` mutation happen in WorktreeService or be a user instruction?**
   - What we know: Worktrees created at `.claude/worktrees/` will show as untracked in git status panels unless gitignored.
   - What's unclear: Whether auto-mutating `.gitignore` is acceptable behavior.
   - Recommendation: Auto-append `.claude/worktrees/` to `.gitignore` on first `createWorktree()` call if the entry is absent. Log the action as a toast ("Added .claude/worktrees/ to .gitignore").

---

## Sources

### Primary (HIGH confidence)

- `code.claude.com/docs/en/cli-reference` — confirmed `--output-format stream-json`, `--include-partial-messages` flag semantics
- `code.claude.com/docs/en/headless` — confirmed stream-json event type structure, `stream_event` wrapper with `.event` field
- `platform.claude.com/docs/en/build-with-claude/extended-thinking` — confirmed thinking block structure: `{ type: "thinking", thinking: string, signature: string }`, thinking blocks appear before text blocks in content array
- `platform.claude.com/docs/en/agent-sdk/streaming-output` — confirmed complete message flow; `AssistantMessage` (non-partial mode) carries full `content` array; `ResultMessage` carries final cost/token data
- Existing codebase — `stdoutParser.ts`, `timeline.ts`, `gitHandlers.ts`, `storeHandlers.ts`, `store/schema.ts`, `preload/index.ts` all read directly

### Secondary (MEDIUM confidence)

- `git-scm.com/docs/git-worktree` — `git worktree add`, `list --porcelain`, `remove --force` syntax confirmed
- `simple-git` node_modules type definitions inspected — confirmed no `worktreeAdd/List/Remove` methods exist in 3.33.0; `raw()` is the correct path

### Tertiary (LOW confidence)

- WebSearch result re: `result.usage.input_tokens` field name — consistent with Anthropic API convention but field names in Claude CLI `result` event not officially documented in a single reference. The existing code confirms `total_cost_usd` at top level; token sub-object should be validated empirically when implementing.

---

## Metadata

**Confidence breakdown:**

- Standard stack: HIGH — all libraries already installed; no new dependencies
- Stream-json event structure (text/tool_use): HIGH — confirmed via official docs
- Thinking block structure: HIGH — confirmed via official extended thinking docs
- Token field names in `result` event: MEDIUM — consistent with API convention but CLI-specific nesting not in a single authoritative reference
- simple-git worktree via `raw()`: HIGH — confirmed by inspecting installed type definitions (no worktree API exists)
- Architecture patterns: HIGH — all patterns derived from existing codebase

**Research date:** 2026-03-20
**Valid until:** 2026-04-20 (Claude CLI stream-json format is stable but evolving)
