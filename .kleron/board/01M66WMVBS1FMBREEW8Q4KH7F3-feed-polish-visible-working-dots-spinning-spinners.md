---
taskId: 01M66WMVBS1FMBREEW8Q4KH7F3
title: >-
  Feed polish: visible working dots, spinning spinners, chain icon inline with
  the run title
status: todo
priority: medium
labels:
  - familiar
  - ui
  - p2.8
workstream: WS31
workstreamId: WS31-69
dependsOn:
  - 01M66WHQ3DV7S84B04WV4CQ3K3
effort: low
order: 33
created: '2026-10-30T17:10:16.182Z'
updated: '2026-10-30T17:10:16.182Z'
---
Owner bug reports from the 2026-10-30 review. Check each in the rendered DOM before changing markup (AGENTS.md Debugging Approach).

## 1. Working dots are too faint (light and dark)
`FamiliarInbox.vue` (the `v-if="working"` row near the bottom of the feed): the dots are `size-1 rounded-full bg-muted animate-bounce`, in a `text-xs text-muted` row. `bg-muted` is the muted *background* token, so they nearly vanish in both color modes.
- Use a foreground-strength token (e.g. `bg-(--ui-text-dimmed)` / `bg-current` on a `text-muted` or `text-primary` parent), and `size-1.5`. Check contrast in both modes. Keep `motion-reduce:animate-none` and the stagger.

## 2. Spinners that don't spin
- `FamiliarChains.vue`: `STEP_META.current` uses `i-lucide-loader-circle` but its classes are `['size-4 shrink-0', color]`, with no `animate-spin`.
- `FamiliarRuns.vue`: the run state icon from `familiarRunBadge(...).icon` (`loader-circle` for `running`) has no `animate-spin`.
- Audit every Familiar component and `familiarFormat.ts` for a loader icon shown in a live state. House style: `<UIcon name="i-lucide-loader-circle" class="size-3.5 animate-spin text-muted" />` (`AgentRunRow.vue`, `ChatWaitingBar.vue`), or `:ui="{ leadingIcon: 'animate-spin' }"` on badges and buttons (`SubagentHeaderMeta.vue`, `KanbanCardPopover.vue`). Prefer a small shared helper (e.g. a `spin` flag returned beside `icon` by the badge helpers) over per-site checks.

## 3. Chain icon above the run title
`FamiliarRuns.vue` `#goal-cell` for chain rows: `<p class="truncate text-default"><UIcon name="i-lucide-link" class="size-3.5 align-[-2px] text-muted" /> {{ chainLabel(row) }}`. The markup is inline, yet it renders on its own line. Inspect the cell's DOM and computed `display` (UIcon may render as a block, or the cell wraps). Fix with `flex items-center gap-1 min-w-0` and a `truncate` span for the label, matching the non-chain title row.

## Acceptance
- The dots are clearly visible in light and dark mode.
- Every loader icon in a running state spins, and none spins when idle.
- The chain icon sits on the same line as the run title, and long titles still truncate.
- Lint (including `audit:colours`) and typecheck pass. The owner checks it in their dev instance.
