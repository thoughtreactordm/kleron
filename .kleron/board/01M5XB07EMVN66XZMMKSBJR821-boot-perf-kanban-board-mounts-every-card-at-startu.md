---
taskId: 01M5XB07EMVN66XZMMKSBJR821
title: >-
  Boot perf: Kanban board mounts every card at startup even when hidden (~250
  ms), plus an unattributed ~400 ms long task
status: triage
priority: medium
labels:
  - perf
  - boot
  - kanban
  - dockview
triageKind: bug
workstream: WS25
workstreamId: WS25-22
order: 14
created: '2026-10-27T00:08:44.753Z'
updated: '2026-10-27T00:08:44.753Z'
---
Found reading `Kleron-dev/logs/diagnostics.jsonl` (2026-10-26). The numbers are from the dev build, which is slower than a packaged one. Re-measure on a packaged build before you chase absolute numbers; the pattern is what matters.

### Evidence
Six dev boots on 2026-10-26 (21:04 → 23:59) all show the same shape in the first ~1.5 s:

| Signal | Every boot |
|---|---|
| `perf:longtask` | 4–6 long tasks, **max 398–477 ms**, ~1 s total |
| `perf:frame` | worst frame ~420 ms at ~1.0 s, second ~300 ms at ~1.5 s |
| `perf:vue` | `<KanbanBoard> mount` **190–250 ms**, `<KanbanColumn> mount` ×6 ~ the same, `<TransitionGroup> mount` ×5 ~205 ms |

The Kanban cost appears even when the Kanban panel is not active (`context.panel.active` was `settings`, `chat` or `familiar` in those boots). `TooltipProvider patch ≈ KanbanBoard mount` because the timings nest (they are inclusive), so the `perf:vue` totals (3–5 s) double-count and should not be read as wall time. The `long task / long frame` numbers are the real cost.

Example (23:56 boot): longtasks at 284 ms (167), **997 ms (408)**, **1540 ms (293)**. The 1540 ms one lines up with the Kanban mount (`perf:vue` top entry at 1541–1548 ms). The 997 ms one has no attributed component. `byScript` only names a `resolve-promise import.then` in a Vite dep chunk (167 ms) and `App.vue` (31 ms).

### Hypotheses to verify
1. **Hidden panels mount fully.** Dockview's default renderer detaches the DOM of a hidden tab, but dockview-vue still mounts the Vue component for every panel in the restored layout. So a Kanban tab behind another tab builds its whole tree at boot.
2. **No virtualization on the board.** The board has ~315 cards (`.kleron/board`). Every card mounts inside a `TransitionGroup` per column, and each card has its own Nuxt UI tooltip/popover/context-menu primitives (`<Primitive>` / `PopperRoot` / `ContextMenuRoot` show up heavily in the boot `perf:vue` entries).
3. **The ~400 ms task at ~1 s** is probably the deferred boot work: `chatStore.init()`, store inits inside `inAppContext` (`App.vue:454`), or the Dockview layout restore that mounts every panel at once. A profile is needed: launch with `--remote-debugging-port` and record a Performance trace of boot (see the memory note on tracing the packaged app).

### Directions (pick after profiling)
- Defer mounting of non-visible panels' heavy content until first shown (render a cheap shell and mount on `onDidVisibilityChange`), or at least for Kanban, Wiki and Git.
- Kanban: drop `TransitionGroup` for the initial render (animate only on moves), render collapsed or done columns lazily, or window long columns.
- Share one tooltip/context-menu instance per board instead of one per card, where Nuxt UI allows it (follow the `KanbanCardPopover` reuse rule).
- Split the 400 ms task: yield between store inits (`requestIdleCallback`, the WS20-11 pattern) so the first paint is not blocked.

### Acceptance
- [ ] A boot trace attached to this card, with the 400 ms and 300 ms tasks attributed.
- [ ] With Kanban in a hidden tab, boot shows no `<KanbanBoard> mount` in `perf:vue` (or under 30 ms).
- [ ] No boot long task over 200 ms on a packaged build with a ~300-card board.
