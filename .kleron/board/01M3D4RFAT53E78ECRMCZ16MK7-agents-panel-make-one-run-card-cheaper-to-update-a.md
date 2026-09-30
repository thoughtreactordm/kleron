---
taskId: 01M3D4RFAT53E78ECRMCZ16MK7
title: >-
  agents panel: make one run card cheaper to update and mount, with no visible
  change
status: todo
priority: medium
labels:
  - renderer
  - performance
  - agents-panel
workstream: WS25
workstreamId: WS25-20
dependsOn:
  - 01M3D2VW79F1B7R4PRX691B5ZC
order: 45
created: '2026-09-25T20:40:24.651Z'
updated: '2026-09-25T20:40:24.651Z'
---
**One `<AgentRunCard>` takes 13–14 ms to update and about 44 ms to mount. After WS25-17 that is the whole remaining cost of the Agents panel while an agent streams. Make the card cheaper without changing anything the user sees or can read.**

## Hard constraint: no loss of information or visible change

The card must render the same content, styling, and behaviour as it does now:

- Same heading (icon, title, agent label, model), status chip, needs-input and hydrating indicators, branch, cost / duration / turns / files row, background tasks, subagent rows, and worktree actions.
- **All tooltips stay**, with the same text and Nuxt UI styling: "Session cost", "Duration", "Turns", "Files changed", "Delete this run from history", "Loading conversation". They are the only labels on bare icons and numbers.
- No native `title` attributes in place of `UTooltip` (the project rule is Nuxt UI first).
- The same update timing: the live duration still ticks every second, and cost, turns and files still update on the event that changes them.

If a fix can't meet this, drop the fix, not the constraint.

## Measured (dev, `perf:vue`, 2026-09-25 20:30–20:32, after WS25-17)

| What | Time |
|---|---|
| `<AgentRunCard>` patch | 13–14 ms each; now 1 per panel update |
| `<AgentRunCard>` mount | 44 ms (a new run appearing) |
| `<AgentsPanel>` patch | 13–15 ms, which is almost entirely the one card |

WS25-17 already cut how often the live card updates: it reuses run objects, and activity time advances at most once a second. This card is about the cost of each update.

## Where the cost probably is (read, not measured)

All in `src/renderer/src/components/agents/AgentRunCard.vue`:

1. **A `WorktreeDiscardDialog` (a `UModal`) is mounted in every card**, open or not, along with its own `useWorktreeActions()` state. With many history runs, that's one dialog per card.
2. **Five or six `UTooltip`s per card.** Each is a small tree of components (tooltip root, trigger, provider-derived theme classes). The delete-button tooltip wraps a `v-if`'d button, so live cards mount a tooltip around nothing.
3. **The whole card re-renders every second for the live clock.** `duration` reads `now` from `useSharedNowWhile`, so the entire template, including every tooltip and icon, patches once a second when only one text node changes.
4. **About 10 `UIcon`s**, plus a `UButton`, `UBadge` and `DelegateRouteBadge` for each subagent row.
5. Smaller: `needsInput` scans `conversationsNeedingInput` with `includes`, and `backgroundTasks` filters `tasksFor` on every recompute.

## Step 1: profile before changing anything

1. **Diagnostics needed:** make sure the branch has the `perf:vue` observer: commit `2006cd1c chore(diagnostics): dev-only per-component render timing` on `wt/1790366936900-36817485`, or the uncommitted copy in the main checkout.
2. **Record child components too:** the observer only records renders of 2 ms or more (`SLOW_RENDER_MS` in `src/renderer/src/diagnostics/install.ts`). Lower it to 0 locally, uncommitted, so the card's child components show up. Or record a DevTools Performance trace: with `app.config.performance` on, Vue's per-component measures appear in the Timings track.
3. **Measure three cases, and note the number of history runs used:**
   - (a) a live card ticking with nothing streaming (the clock alone);
   - (b) a live card while a reply streams;
   - (c) opening the Agents panel (mounting every card).
4. **Rank the child components** by total time. Attack the top one or two only.

## Step 2: fixes, in preferred order

Use whichever of these the profile supports. Each keeps the output identical.

1. **Move the duration into a tiny child component** (e.g. `RunDuration.vue`: takes `startedAt`, `updatedAt`, `status`, and reads the shared clock). The per-second tick then patches one text node, not the whole card.
2. **Mount one discard dialog in `AgentsPanel`, not one per card.** The card emits a request with its worktree; the panel owns `useWorktreeActions()` and a single `WorktreeDiscardDialog`. Same dialog, same text, same flow.
3. **Put the delete button's `v-if` on its `UTooltip`**, so live cards don't mount a tooltip with no trigger.
4. **Tooltips on the metrics row: build them on first interaction.** Render the four metric `UTooltip`s only after the first `pointerenter` or `focusin` on that row, then keep them. Before that, render the identical icon-and-number markup without the tooltip wrapper. The hover shows the same tooltip with the same delay. Check keyboard focus still reaches them. If the metric spans aren't focusable today, don't add or remove focusability.
5. **`v-memo` on the sections that don't change** (heading, branch), keyed on the fields they read, only if the profile still shows them.

Out of scope: virtualizing the history list, changing what the card shows, and changing the store (WS25-17 owns that).

## Tests

- **Component test** (`src/renderer/src/components/agents/__tests__/AgentRunCard.test.ts`, new, or an existing agents test file if there is one):
  - Render a card for a live run and a finished run with a worktree and subagents. Assert the visible text, the tooltip text shown on hover and focus, the status label, and that the delete control and worktree actions are present in exactly the same cases as before.
  - Write it **before** the refactor, against current behaviour, so it proves nothing visible changed.
- **Discard dialog:** clicking Delete on a card's worktree still opens the discard dialog with that worktree's branch, and confirming discards that worktree, not another card's.
- **Clock:** a live card's duration still advances each second. A finished card's duration is fixed.

## Acceptance

- The component test passes before and after, unchanged.
- Side-by-side screenshots of the Agents panel before and after (live run, history, a worktree run, a run with subagents, a tooltip open) show no differences.
- Live, diagnostics on, same history size as the "before" numbers:
  - `<AgentRunCard>` patch under 4 ms;
  - the per-second clock tick no longer shows an `<AgentRunCard>` patch;
  - mount under 15 ms.
- `npm run lint && npm run typecheck` pass.
