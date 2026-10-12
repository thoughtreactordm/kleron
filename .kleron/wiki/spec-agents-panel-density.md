---
title: 'Spec: Agents Panel Density & Responsive Pass'
created: '2026-10-12T20:13:09.164Z'
updated: '2026-10-12T20:13:09.164Z'
---
# Spec: Agents Panel Density & Responsive Pass

**Workstream:** WS9 (Layout & Panels) · **Branch line:** `0-26-0/agent-panel-ux-upgrade` · **Status:** design locked, cards cut

This replaces the old backlog item "Agent panel responsive design pass" (Item 24 in [[pre-1-0-backlog-triage]]).

## Problem

The Agents panel sits in the **left edge sidebar** in every layout preset, tabbed with Explorer and Git, so it usually runs about 240–320px wide. Every `AgentRunCard` gets the same full treatment no matter what state the run is in. One card can stack up to seven blocks:

1. Title, plus agent · model
2. Branch
3. Four metrics
4. A boxed Background tasks list
5. A boxed Subagents list
6. Three worktree buttons
7. A status cluster

History has no limit and repeats a card for every model a conversation used. The result is a panel you have to read when it should be glanceable. At sidebar width, the container-query breakpoints also hide the status labels, so status is a bare colored dot.

## Audit findings

The IDs below are referenced by the cards.

| ID | Finding | Where |
|---|---|---|
| A1 | The branch row shows on every card, usually as the literal `(main)` | `AgentRunCard.vue` branch row |
| A2 | The metrics row is always on, shows zeros, and cost uses 4 decimal places | `AgentRunCard.vue` metrics, `runFormat.ts` |
| A3 | The agent label repeats the model and the brand icon | `AgentRunCard.vue` heading |
| A4 | A "Done" chip on every History card repeats the section heading | status chip |
| A5 | Bordered sub-panels nested inside a bordered card | Background tasks / Subagents blocks |
| A6 | Subagent lists have no cap, and history cards **re-hydrate evicted subagents from SQLite on mount** | `AgentRunCard.vue` hydrate `watch` |
| A7 | Subagent rows pack seven parts; the status badge repeats the icon and the maximize icon is redundant | `SubagentRow.vue` |
| A8 | Three labeled worktree buttons on every worktree card wrap at sidebar width | worktree action row |
| A9 | **Two trash icons with different meanings:** the hover trash removes the run record, the red Delete discards the worktree | heading trash vs worktree Delete |
| A10 | History has no limit or grouping, and there is one card per (conversation, model) | `agentRuns.historyRuns` |
| A11 | The header count is running + history + jobs added together, which says nothing useful | `AgentsPanel.vue` header |
| B1 | At sidebar width, status labels are always hidden (`@2xs`/`@xs`): color-only status with no tooltip or aria | chip, `runStatusStyle.ts` |
| B2 | **Bug:** the subagent model span is `shrink-0 truncate`, and the right cluster is `shrink-0`, so the *title* shrinks to nothing | `SubagentRow.vue` |
| B3 | The heading status cluster is `shrink-0` and takes space from the title | `AgentRunCard.vue` heading |
| B4 | Nothing adapts when the panel is wide; cards just stretch | — |
| B5 | Only the card is a container query; the panel isn't | `AgentsPanel.vue` |
| C1 | Nested interactive elements: a `div role="button"` contains buttons and a popover. It handles Enter only, not Space | `AgentRunCard.vue` root |
| C2 | "Clear" is a raw `<button>` with no confirm; `deleteRun` failures only reach `console.error` | `AgentsPanel.vue`, `agentRuns.deleteRun` |
| C3 | "Active" mixes idle sessions with running ones, and Needs input doesn't sort first | `statusForConv`, `runningRuns` |
| C4 | The hover-only trash is invisible to keyboard and touch users | heading trash |

## Goals

- **Sidebar first.** The narrow layout (~240–420px) is the primary target and must be glanceable: one or two lines per conversation.
- **State-tiered density.** Show only what the run's state calls for. Detail is one click or hover away, never permanently on screen.
- **A wide analytical mode.** When the panel is docked wide, switch to a table with a summary strip, not stretched cards.
- **One row per conversation.** Runs for different models fold into their conversation.
- Fix the safety and a11y bugs: A9, B1, B2, C1, C2.

## Non-goals

- No new run metrics or telemetry. `turnCount` and `filesChanged` stay in the data model but leave the UI.
- No changes to how runs are derived from stream events or how they persist.
- No notification center. Needs input stays surfaced here, as in WS17-5.

## Locked decisions

| # | Decision | Rationale |
|---|---|---|
| D1 | **Narrow is primary.** The panel itself becomes the `@container/agents`. Wide mode turns on at **≥ 42rem** of panel width (`@2xl`). | The user keeps Agents as a sidebar; wide is an occasional analytical view. |
| D2 | **Fold history per conversation.** One row per `conversationId`. Models used become a list on the group; cost is summed; status comes from the live run, else the latest run. | User decision. It removes the duplicate-title cards (A10). |
| D3 | **Turns and files leave the UI** at every width. | User doesn't use them. Fields stay on `AgentRun`. |
| D4 | **Cost is compact:** `<$0.01`, otherwise 2 decimal places. The exact value goes in a tooltip and in the wide table. | A2: 4 decimal places is the widest item on the card. |
| D5 | **Status = dot + tooltip + aria-label at every width.** A text pill shows only for states that need attention: **Needs input**, **Error**, **Timed out**. Running pulses. Idle and Done are dot-only. | B1 and A4. Exceptions earn space; normal states don't. |
| D6 | **One overflow menu per row** (`UDropdownMenu`, `i-lucide-ellipsis-vertical`) holds every per-run action. It stays visible but dimmed, and brightens on row hover or focus. | Fixes A8, A9 and C4. |
| D7 | **The row's click target is a real `<button>`** (the title area). The menu and route badges are siblings, not children. | C1. |
| D8 | **Sections in order: Needs input → Running → Idle → History → panel jobs.** Idle rows are compact, one line. | C3. |
| D9 | **History is grouped by day** (Today / Yesterday / This week / Older), shows the newest **10**, then a "Show N more" button. The section is collapsible, and its collapsed state persists in the panel's local state. | A10. |
| D10 | **Subagents and background tasks collapse into one summary chip** on Running rows, e.g. `▸ 2 running · 5 subagents`. It expands inline, at most one level deep, with no bordered sub-panel. | A5, A6, A7. |
| D11 | **History rows never hydrate subagents on mount.** They load on first expand. | A6: removes a SQLite read per history card. |
| D12 | **The branch shows only for worktree runs** and is never `(main)`. | A1. |
| D13 | **Destructive actions confirm.** Discard worktree reuses `WorktreeDiscardDialog`. Clear history gets a `UModal` confirm. Failures go through `notifyError`. | C2, plus the error-handling rules in AGENTS.md. |
| D14 | **No new feature flag**, so no `minTier`. `agents.showBackgroundTasks` keeps gating the subagent and background-task summary. | WS24 governance: nothing new to gate. |

## Data shape (frontloaded)

Grouping lives in the existing `agentRuns` store as a new computed. It is built from the existing `runs` list, not a second store (Golden Rule 1). The type goes next to `AgentRun` in `src/shared/agents/run.ts`.

```ts
/** One conversation's runs folded into a single panel row (D2). */
export interface ConversationRunGroup {
  conversationId: string
  title: string
  agentLabel: string
  agentIcon?: string
  /** Every run for this conversation, newest activity first. runs[0] is the current one. */
  runs: AgentRun[]
  /** Distinct displayable models, newest first. */
  models: string[]
  /** Live run's status if one is active, else runs[0].status. */
  status: AgentRunStatus
  /** Sum of runs[].costUsd. */
  costUsd: number
  /** Earliest startedAt across runs. */
  startedAt?: string
  /** Latest updatedAt across runs. */
  updatedAt?: string
  /** From the live worktree binding (as today), else undefined. */
  worktreeId?: string
  branch?: string
}
```

Store additions (`src/renderer/src/stores/agentRuns.ts`):

- `conversationGroups: ComputedRef<ConversationRunGroup[]>`, structurally shared like `runs` (`sameItems`).
- `needsInputGroups`, `runningGroups`, `idleGroups` and `historyGroups`, split per D8. `needsInput` reads `chatStore.conversationsNeedingInput`.
- `deleteConversationRuns(convId)` deletes every run for a conversation. It replaces the per-model call sites in the panel. `deleteRun` stays because `clearHistory` uses it internally.
- `deleteRun` reports failures through `notifyError` instead of `console.error`.
- `runningRuns` and `historyRuns` stay until the panel no longer uses them, then they're removed if nothing else reads them. The sidebar badge uses `byConversationId`, which is unchanged.

## Narrow layout (< 42rem)

```
Agents                          2 running · 1 needs input
─────────────────────────────────────────────────────────
NEEDS INPUT
 [◆] Fix preview bounds on mac        [✋ Needs input] ⋮
     opus-5-5 · 4m 12s · $0.38
RUNNING
 [◆] Kiro ACP session respawn                       ● ⋮
     opus-5-5 · 12m 03s · $1.12   ⎇ ws28/acp-respawn
     ▸ 2 running · 5 subagents
IDLE
 [◆] Theme token audit                     ● 3m ago ⋮
HISTORY  14                                 Clear ⌄
 Today
 [◆] Delegate routing profiles             ● 2h ago ⋮
 [◆] Prose autosave race          [Error]  ● 3h ago ⋮
 Yesterday
 …
 Show 4 more
PROSE AI  2
 ⟳ Rewrite selection · cheap-model           18s
```

Row anatomy:

- **Line 1:** brand icon · title (`truncate`, `min-w-0`, `flex-1`) · attention pill (D5) · status dot (tooltip) · trailing meta · overflow menu. The trailing meta is relative time on Idle and History rows; on Running rows, live duration moves to line 2.
- **Line 2** (Needs input and Running only): primary model (mono, dimmed, truncates first) · duration · cost (D4) · branch (D12, truncates second). When a conversation used more than one model, show `opus-5-5 +1` with the full list in a tooltip.
- **Line 3** (Running only, when subagents or background tasks exist): the D10 summary chip. Expanded rows are `SubagentRow`s, indented, with no surrounding box.
- **History and Idle rows are a single line.** Clicking the title focuses the chat (as today). The menu holds everything else.

Overflow menu items, shown in this order when they apply:

1. Open chat
2. Expand / collapse subagents (when present)
3. *(separator; worktree runs only)*
4. Preview worktree
5. Merge worktree
6. Discard worktree… (error color, confirms)
7. *(separator)*
8. Remove from Agents (terminal states only; its description says the chat is kept)

## Wide layout (≥ 42rem): analytical mode

Switching is a `v-if` on panel width measured with a ResizeObserver, following `KanbanStreamsView`. CSS-only isn't an option because the table and the list are different trees.

- **Summary strip** (top): Running · Needs input · Conversations today · Cost today · Cost this week. "Today" means local day, from `updatedAt`.
- **`UTable`** (house reference: `SettingsRouting.vue`), one row per `ConversationRunGroup`. Columns: Status (dot + label, D5 shows full text here) · Conversation (icon + title) · Agent · Models · Branch (worktree only) · Duration · Cost (exact, 2dp+) · Subagents (`running/total`) · Last activity (relative, with the absolute time in a tooltip) · Actions (the same overflow menu).
- Sortable by Last activity (default, descending), Cost and Duration. Filter by section with a `UTabs` segmented control (All / Active / History).
- Clicking a row focuses the chat. Subagents expand as a table sub-row.
- Panel jobs (Prose AI) render under the table as a compact list, the same as narrow.

## Accessibility

- The status dot carries `role="img"` and an `aria-label` (e.g. "Status: Running"), and gets the same text in a tooltip.
- Row buttons get a real `<button>`, so Enter and Space both work. The menu trigger has `aria-label="Run actions"`.
- Nothing is reachable only by hover (D6).

## Card plan (WS9)

| Card | Title | Depends on | Findings |
|---|---|---|---|
| WS9-15 | Fix subagent row truncation and add accessible status | — | B2, B1, A7 |
| WS9-16 | Group runs per conversation in the agentRuns store | — | A10, A11 data, C3 data |
| WS9-17 | Overflow action menu + safe destructive actions | WS9-15 | A8, A9, C1, C2, C4, D13 |
| WS9-18 | Tiered compact rows and sections (narrow) | WS9-16, WS9-17 | A1–A4, A11, B3, C3, D4, D5, D8, D12 |
| WS9-19 | Collapsible subagent summary + lazy hydrate | WS9-18 | A5, A6, A7, D10, D11 |
| WS9-20 | History day grouping and show-more | WS9-18 | A10, D9 |
| WS9-21 | Wide analytical mode (table + summary strip), in backlog | WS9-16, WS9-17 | B4, B5 |

WS9-15 and WS9-16 can run in parallel; they touch different files. WS9-19 and WS9-20 can run in parallel after WS9-18. WS9-21 can start after WS9-16 and WS9-17, but it will conflict in `AgentsPanel.vue` with WS9-18 to WS9-20, so land it last.

## Open questions

- None blocking. Revisit the 42rem threshold and the 10-row history page size after card 4 is tried in the dev instance.
