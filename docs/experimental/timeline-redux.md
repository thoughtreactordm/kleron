# Timeline Redux: Analysis, Shortcomings, and Alternatives

> **Status**: Exploratory — not committed to any direction yet.
> **Date**: 2026-05-16
> **Context**: M3 Phase 5 (Timeline ↔ Chat Bidirectional Flow) is on the roadmap but unstarted. This document evaluates whether the Timeline panel should be overhauled, absorbed into Chat, or replaced entirely.

---

## 1. What Timeline Does Today

The Timeline panel is a **real-time event monitor** docked in the right slot. It captures the full agent lifecycle — start, thinking, tool calls, file edits, shell commands, errors, completions — and displays them as a chronological feed. It also houses the **Active Worktrees** section, which provides worktree management (run dev, review, merge, discard).

### Data pipeline

```
PTY output (main process)
  → StreamParserService (JSON stream parsing, per-terminal state machine)
    → IPC: parser:event, parser:cost, parser:handoff
      → stdoutParser.ts (renderer)
        ├─ Timeline store (event accumulation, persistence)
        └─ Chat store (message streaming — tool-use parts, thinking, etc.)
```

Events flow to **both** Timeline and Chat simultaneously. The same agent activity appears in two places with different presentations: Timeline shows a flat event feed; Chat shows structured conversational messages.

### What it tracks

| Data | Source | Presentation |
|------|--------|-------------|
| Agent lifecycle (start/complete/error) | StreamParser | Status icons + messages |
| Thinking/reasoning | StreamParser | Italic mono text, expandable |
| Tool calls (file-edit, shell-cmd, generic) | StreamParser | Icon-coded entries |
| Tool results | StreamParser | Paired with tool-use |
| Per-agent cost (live + final) | StreamParser cost channel | Token counts + USD |
| Terminal open/close | Terminal store | Status entries |
| Review readiness | reviewBridgeHandler | Action button → Review panel |
| Active worktrees | Worktrees store | Collapsible section with actions |
| Handoff data | StreamParser handoff channel | Stored but not visibly consumed |

### Persistence

Events are grouped into `TimelineRunSession` objects (keyed by terminal ID), persisted per-project via electron-store. Capped at 50 sessions. Debounced 3s writes with synchronous flush on app close.

### Filtering

- **Type filter**: All / Running / Complete / Error (mutually exclusive)
- **Worktree filter**: Click a worktree to scope to its events (overrides type filter — can't combine)
- **Sort**: Newest-first or oldest-first
- **No text search**, no date range, no grouping by session/turn

---

## 2. Shortcomings

### 2.1 Identity crisis: event log vs. operations dashboard

Timeline tries to be two things:

1. **Event log** — a scrolling feed of every agent action (thinking, tool use, file edits). This is useful during active runs but becomes noise once the agent completes. Nobody scrolls through 200 `agent:tool-use` entries to understand what happened.

2. **Operations dashboard** — worktree management, review triggers, cost tracking. This is useful before, during, and after runs. But it's buried under the event noise.

These two roles have different lifecycles, different audiences (observability vs. workflow), and fight for the same vertical space.

### 2.2 Redundant with Chat

Since `stdoutParser.ts` routes events to **both** stores, the Chat panel already shows:
- Full multi-turn conversation with thinking/reasoning blocks
- Structured tool-use parts (file paths, command names, results)
- Diff cards showing actual file changes
- Token counts and cost via the UsageHUD
- Error states and retry capability

Chat presents this information **better** — conversationally, with rich rendering, persistence in SQLite, and the ability to respond. Timeline presents the same information as a flat, context-free event stream. For any single-agent conversation, the Chat panel is strictly superior for understanding what happened.

### 2.3 Worktrees feel bolted on

The Active Worktrees section lives in Timeline because worktrees are associated with agent runs. But the connection is thin:
- Worktrees store has **no back-reference to conversations** — it tracks `terminalId` but not `conversationId`
- Chat store binds to a worktree at kickoff time (`bindChatWorktree`), but this binding is one-way and invisible in the Timeline
- You can't click a worktree in Timeline and see its conversation. You can only filter timeline events.
- Merge/discard actions are useful but have nothing to do with "timeline" as a concept

### 2.4 No session/turn grouping

Events are a flat list. A 30-minute multi-turn agent session produces hundreds of events with no visual hierarchy. There's no concept of "Turn 1 did X, Turn 2 did Y" — just a chronological stream. The `turn:start`/`turn:end` events exist in the type system but aren't used for visual grouping.

### 2.5 Filtering is too coarse

- Type filter (Running/Complete/Error) maps events to buckets but can't combine with worktree filter
- No text search (can't find "all events mentioning Dockerfile")
- No date/time range
- No grouping by agent, conversation, or session
- For multi-agent orchestration, the flat feed will be completely unusable

### 2.6 Handoff data is captured but invisible

`timelineStore.storeHandoff()` saves structured handoff data per agent, but nothing in the UI reads it. This was likely intended for future agent-to-agent orchestration visibility but never shipped.

### 2.7 Persistence is fragile

- electron-store with no schema versioning — corrupted data silently drops
- 50-session cap is arbitrary and has no UI indication when events are being evicted
- `persistCurrentRun` is deprecated but still called from terminal store
- No migration path if `TimelineRunSession` shape changes

### 2.8 File structure is confusing

Multiple files with overlapping names:
- `components/timeline/TimelinePanel.vue` — the real panel wrapper (header + close button)
- `components/panels/TimelinePanel.vue` — stub/placeholder
- `components/panels/TimelinePanelWrapper.vue` — Dockview wrapper
- `components/layout/spike-panels/TimelinePanel.vue` — experimental spike
- `components/Timeline.vue` — the actual 710-line component with all the logic

Four files named "TimelinePanel" plus one named "Timeline" that does the real work.

---

## 3. What Timeline Gets Right

Before we nix anything, what's genuinely valuable:

1. **Cross-agent visibility** — when multiple agents run across worktrees, Timeline is the only unified view. Chat shows one conversation at a time.

2. **Worktree lifecycle management** — merge/discard/review actions are essential for parallel agent workflows. They need to live somewhere accessible.

3. **Real-time cost monitoring** — live token/cost updates during runs, aggregated per agent. Chat's UsageHUD shows per-conversation cost but not cross-agent totals.

4. **Drag-to-Chat context cards** — pinning a timeline event as context for a new prompt is a useful bridge between observation and action.

5. **Persistence across sessions** — being able to see what agents did in previous app sessions (even if the presentation is rough) is valuable for continuity.

6. **Review bridge** — automatic `review:ready` events with one-click navigation to diff tabs is a clean workflow accelerator.

---

## 4. Options

### Option A: Keep Timeline, fix the shortcomings

**Approach**: Refactor Timeline into a proper operations dashboard. Drop the noisy event-by-event feed in favor of session summaries.

**Changes**:
- Replace flat event list with **session cards** — one card per agent run showing: agent, branch, duration, cost, outcome (success/error), file count changed
- Expand a session card to see turn-by-turn breakdown (grouped by `turn:start`/`turn:end`)
- Keep worktrees section as-is (it works fine)
- Add text search over event messages
- Allow combining type + worktree filters
- Add "Open in Chat" action on session cards (requires conversation ↔ worktree linking)
- Fix persistence: add schema version, migrate on load, increase cap or use SQLite

**Pros**: Lowest disruption. Timeline panel stays where users expect it. Fixes the core usability issues.

**Cons**: Still a separate panel. Still duplicates some Chat information. Doesn't solve the "two places to look" problem.

**Effort**: Medium — mostly UI refactor + store changes. No architectural shifts.

### Option B: Absorb Timeline into Chat as a submenu/sidebar section

**Approach**: Eliminate the Timeline panel. Move its unique value into the Chat panel as a secondary view.

**Design sketch**:
```
Chat Panel (expanded)
├── Sidebar
│   ├── Conversations (existing)
│   ├── ─────────────────
│   ├── Worktrees          ← moved from Timeline
│   │   ├── wt/feature-x (running)  [merge] [review] [discard]
│   │   └── wt/fix-y (done)         [merge] [review] [discard]
│   └── ─────────────────
│   └── Background Runs    ← new: headless agent runs (M3 "demotion")
│       └── "Refactor auth" (78% tokens)  [Elevate to Chat]
└── Main Area
    ├── Message thread (existing)
    ├── Per-conversation activity log  ← collapsed by default, shows
    │   the timeline events scoped to THIS conversation only
    └── Prompt area (existing)
```

**Key behaviors**:
- Each conversation already binds to a worktree — display that worktree's status inline (badge on the conversation in sidebar)
- "Background Runs" section shows headless/demoted runs with their worktrees. Click to elevate into a full conversation (M3 Phase 5 "elevation")
- The per-conversation activity log replaces the event feed but scoped: you see events for the conversation you're looking at, not all conversations
- Cross-agent cost summary moves to a small footer/HUD in the sidebar (aggregate across all active runs)
- Worktree actions (merge/discard/review) become context menu items on conversations that have bound worktrees
- Drag-to-chat becomes unnecessary — events are already in the chat context

**Pros**: One place to look. Conversations are the natural unit of agent work. Worktrees are displayed where they matter (next to their conversation). Eliminates a panel, simplifying the layout.

**Cons**: Chat panel becomes heavier. Cross-agent overview is harder (you'd need to scan conversations, not see a unified feed). Sidebar gets crowded. Big refactor.

**Effort**: High — touches Chat.vue (already 1451 lines), chat store, sidebar, layout presets. Must wait for M3 P2 (multi-chat) to be solid.

### Option C: Replace Timeline with an "Agent Runs" panel

**Approach**: Kill the event-level timeline. Replace it with a purpose-built **Agent Runs** panel that tracks runs as first-class objects, not events.

**Data model**:
```ts
interface AgentRun {
  id: string
  conversationId?: string    // linked chat conversation
  worktreeId?: string        // linked worktree
  agentLabel: string
  branch: string
  status: 'running' | 'done' | 'error' | 'background'
  startedAt: string
  completedAt?: string
  cost: { inputTokens: number; outputTokens: number; usd: number }
  filesChanged: string[]
  turnCount: number
  errorSummary?: string
}
```

**UI**: Card-based layout. Each card shows one agent run with summary stats. Expand for turn breakdown. Actions: review, merge, discard, elevate to chat, re-run.

**Worktrees aren't a separate section** — they're a property of the run. A run with a worktree shows branch name + worktree actions. A FAFO run shows "(main branch)" and only has review.

**Pros**: Clean mental model — "what are my agents doing?" is answered by a list of runs, not a stream of events. Worktrees are naturally integrated. First-class conversation linking solves the "open in chat" gap.

**Cons**: New panel + new store + new data model. Event-level detail still needs to live somewhere (collapsed inside run cards, or in chat). Non-trivial migration from current timeline persistence.

**Effort**: High — new component tree, new store, migration from timeline store. But the result is significantly cleaner than patching Timeline.

### Option D: Hybrid — slim Timeline + Chat sidebar worktrees

**Approach**: Split Timeline's two roles between two homes:

1. **Worktrees + run management → Chat sidebar** (as in Option B, but lighter)
2. **Event stream → keep as a slim, optional panel** for power users who want raw observability

**Chat sidebar gains**:
- Worktrees section with actions (moved from Timeline)
- Conversation badges showing worktree branch + status
- Background runs section (for M3 demotion)

**Timeline panel becomes**:
- Optional (hidden by default in non-Debugging layouts)
- Pure event stream — no worktrees section, no operational actions
- Advanced filtering (text search, combined type + worktree, date range)
- Useful for debugging agent behavior, not for everyday workflow

**Pros**: Best of both worlds. Casual users never see Timeline. Power users get raw events when debugging. Worktrees live where they're useful. Chat sidebar gains modest weight.

**Cons**: Two changes instead of one. Timeline still exists (maintenance surface). Need to be disciplined about not letting Timeline creep back into "operations dashboard" territory.

**Effort**: Medium — move worktree section to chat sidebar, strip Timeline down, add sidebar section. Less invasive than full absorption.

---

## 5. Recommendation

**Option D (Hybrid)** is the pragmatic choice for the M3 timeframe. Here's why:

1. **Worktrees in the Chat sidebar is the clear win.** That's where you manage your work — you shouldn't have to open a separate panel to merge a branch that's attached to the conversation you're looking at. This change alone eliminates the biggest UX friction.

2. **The event stream has real value for debugging** but is noise for normal use. Making it optional and slim (no operational controls, just observability) clarifies its role. The `Debugging` layout preset can show it by default; other presets hide it.

3. **It doesn't block on M3 Phase 5.** The worktree section move is independent of elevation/demotion. When Phase 5 ships, the "Background Runs" section naturally extends the chat sidebar. The timeline event stream stays as raw observability and doesn't need to participate in the bidirectional flow.

4. **Lowest risk of Chat bloat.** Options B and C turn Chat into a much heavier component. With D, Chat gains one sidebar section (~100 lines of template) and Timeline loses one section. Net complexity stays flat.

If we later find that even the slim Timeline panel isn't earning its keep, it's trivial to delete — it would have no operational responsibilities left, just a read-only event log.

---

## 6. What changes concretely (Option D sketch)

### Phase 1: Move worktrees to Chat sidebar

**Move**:
- `WorktreeSection.vue` → render inside `ChatSidebar.vue` below conversations list
- `WorktreeRow.vue` → unchanged, just re-parented
- `WorktreeDiscardDialog.vue` → stays as-is, triggered from new location

**Add to Chat sidebar**:
- Worktree status badges on conversations that have `chatSession.worktreeId`
- "Open Terminal" context menu on worktree rows

**Add to worktrees store**:
- `conversationId` field on `WorktreeInfo` — set at kickoff time alongside `chatStore.bindChatWorktree()`
- `byConversationId(convId)` getter

**Remove from Timeline**:
- WorktreeSection import and rendering
- `activeWorktreeFilter` (worktree scoping moves to "show conversation" in sidebar)
- Worktree action handlers (handleWorktreeMerge, handleWorktreeReview, etc.) — moved to Chat

### Phase 2: Slim down Timeline

**Remove from Timeline.vue**:
- Worktree filter indicator bar
- `WorktreeDiscardDialog` (moved)
- Worktree action handlers (moved)

**Add to Timeline**:
- Text search input (filter events by message content)
- Combined type + worktree filter (now that worktrees are identified by conversation)
- Turn grouping (collapsible sections using `turn:start`/`turn:end` boundaries)
- Session separator lines (visual break between different agent runs)

**Layout presets**:
- `Debugging` preset: Timeline visible in right slot
- All other presets: Timeline hidden by default (available via View menu / command palette)

### Phase 3: Conversation ↔ Run linking (aligns with M3 P5)

**Add**:
- "Background Runs" section in Chat sidebar (for headless/demoted runs)
- "Elevate to Chat" action on background runs
- "Run in Background" toggle on Chat prompt (demotion)
- `AgentRun` as a first-class concept linking conversation + worktree + timeline events

This phase is essentially M3 Phase 5 with the groundwork laid by Phases 1-2.

---

## 7. Open questions

1. **Should worktree actions (merge/discard) require the conversation to be selected?** Or should they always be accessible from the sidebar regardless of which conversation is active?

2. **Cross-agent cost summary** — if Timeline loses operational responsibility, where does the aggregate cost across all running agents live? A small footer in the Chat sidebar? A HUD widget?

3. **Persistence migration** — if we add `conversationId` to worktree info and restructure timeline persistence, do we need a migration for existing electron-store data, or is it acceptable to start fresh (timeline history is low-value)?

4. **Event granularity** — should the slimmed Timeline show every event type, or collapse to session-level summaries (like Option C) with expandable detail? The current event-per-line display doesn't scale past ~50 events.

5. **Multi-agent orchestration (M5)** — when one orchestrator model dispatches work to multiple sub-agents, does the flat event stream or the run-card model serve better? This is future work but worth considering before committing to a structure.
