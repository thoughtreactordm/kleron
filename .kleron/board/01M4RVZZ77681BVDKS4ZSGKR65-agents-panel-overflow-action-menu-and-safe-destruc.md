---
taskId: 01M4RVZZ77681BVDKS4ZSGKR65
title: 'Agents panel: overflow action menu and safe destructive actions'
status: in-review
priority: high
labels:
  - agents-panel
  - a11y
  - safety
workstream: WS9
workstreamId: WS9-17
dependsOn:
  - 01M4RVZD8MWXJD2XJ038TY3EZ5
order: 2
created: '2026-10-12T20:13:48.134Z'
updated: '2026-10-12T21:15:24.928Z'
---
Spec: [[spec-agents-panel-density]] · Findings **A8, A9, C1, C2, C4** · Decisions **D6, D7, D13** · Card 3 of 7 (after card 1)

## Why
- **A9:** one card has two trash icons that do different things. The hover trash removes the run record; the red Delete discards the worktree.
- **A8:** three labeled worktree buttons wrap at sidebar width.
- **C1:** the card root is a `div role="button"` that contains buttons and a popover (nested interactive elements). It handles Enter only.
- **C4:** the delete button is `opacity-0` until hover.
- **C2:** "Clear" is a raw `<button>` with no confirm.

## Scope
- Restructure `AgentRunCard.vue` so the click target is a real `<button>` covering the title area, which focuses the chat (D7). The menu, route badges and subagent rows become siblings, never descendants.
- Add one `UDropdownMenu` per run (`i-lucide-ellipsis-vertical`, `aria-label="Run actions"`). It stays visible but dimmed and goes full opacity on row hover or focus-within (D6). Items, in order and only when they apply:
  1. Open chat
  2. *(separator)*
  3. Preview worktree
  4. Merge worktree
  5. Discard worktree… (error color, uses `WorktreeDiscardDialog` via `useWorktreeActions`)
  6. *(separator)*
  7. Remove from Agents (terminal only; description: "The chat is kept")
- Remove the hover trash and the worktree button row.
- Clear history becomes a `UButton` (xs, ghost) with a `UModal` confirm that states the count. It's wired to `deleteConversationRuns` once card 2 lands; until then use `clearHistory`.
- Add a command palette entry **"Agents: Clear run history"** (standing policy: features ship palette entries).

## Acceptance
- Keyboard: Tab reaches the row button and then the menu trigger. Enter or Space on the row focuses the chat. The menu opens with Enter, Space or ArrowDown.
- No card has more than one destructive affordance visible, and Discard always confirms.
- Lint and typecheck pass.
