---
taskId: 01M5XB07EMVN66XZMMKSBJR821
title: >-
  Boot perf: Kanban board mounts every card at startup even when hidden (~250
  ms), plus an unattributed ~400 ms long task
status: todo
priority: medium
labels:
  - perf
  - boot
  - kanban
  - dockview
triageKind: bug
workstream: WS25
workstreamId: WS25-22
order: 59
created: '2026-10-27T00:08:44.753Z'
updated: '2026-11-03T21:56:22.590Z'
---
Found reading `Kleron-dev/logs/diagnostics.jsonl` (2026-10-26). Six dev boots each showed 4-6 long tasks (max 398-477 ms) in the first ~1.5 s, plus `<KanbanBoard> mount` at 190-250 ms **even when the Kanban panel was a hidden tab**. Dev numbers are inflated; re-measure on a packaged build.

### Validated 2026-11-03 (`0-27-1/pkm-and-evaluation`)
**Hypothesis 1 is confirmed: hidden panels mount fully.**
- `PanelHost.vue` renders `DockviewVue` with no `renderer` prop, so it uses the default `onlyWhenVisible`. `onReady` runs `layout.restoreLiveLayout()` → `api.fromJSON` (`stores/layout.ts:~1055`).
- `fromJSON` constructs every panel and calls `panel.init` right away (`dockview-core` `deserializer.js:28-31`). In dockview-vue, `init` mounts the Vue tree into a detached div (`dockview-vue.es.js:71-86`). `onlyWhenVisible` only controls whether the DOM is attached, not whether the component mounts.
- `KanbanPanel.vue:578` calls `void kanban.init()` on mount, so a hidden Kanban tab also fetches the board and then renders all ~315 cards in one Vue flush.
- No panel in the app defers its body until visible. Preview and Artifact only hide their native views on `onDidVisibilityChange`.

**Hypothesis 2 is partly wrong: per-card cost is already lean.** The board is not windowed (`KanbanStreamsView` is the only virtualized view). Each card mounts a `UContextMenu` + `UCard`, plus a `UBadge`/`UIcon` where shown. `LazyTooltip` renders only its trigger, `KanbanCardPopover` is `v-if="armed"` (armed on first hover/focus), and the action dialogs are shared through the panel. `TransitionGroup` uses `:css="false"` with leave hooks only and no `appear`, so it does not animate the first paint. Gating the mount matters more than making each card cheaper.

**Hypothesis 3 (the ~400 ms task) is still unattributed.** The likeliest cause is `fromJSON` mounting every restored panel in a single synchronous pass right after `appReady = true` (`App.vue:~512`). There is no `perfSpan` around the layout restore, so the logs can't confirm it.

### Fix (smallest first)
1. **Gate Kanban on first visibility.** In `KanbanPanel`, add a `shown` flag that starts at **false**. Don't read `api.isVisible` during setup: it defaults to `true` and only gets corrected in `updateParentGroup`, after every panel has inited. Subscribe to `onDidVisibilityChange` in setup, then set the flag from `api.isVisible` in a `queueMicrotask`. Render `KanbanBoard`/`KanbanStreamsView` **and** call `kanban.init()` only once `shown` is true. After that, keep it mounted (don't unmount on hide).
2. If step 1 works, pull it into a small shared composable (e.g. `usePanelFirstShown(api)`) and apply it to the other heavy panels (Wiki, Git, Agents). Do this as a separate change after measuring.
3. Add a `perfSpan` around `restoreLiveLayout()` so the boot long task gets attributed.
4. Only if a visible board is still slow: window long columns.

### Acceptance
- [ ] Wrap the layout restore in a `perfSpan` and attribute the ~400 ms task (or attach a boot trace).
- [ ] With Kanban in a hidden tab, boot shows no `<KanbanBoard> mount` in `perf:vue` and no `kanbanGetBoard` call until the tab is first shown.
- [ ] Showing the tab for the first time renders the board, and later tab switches keep it mounted, with no refetch or scroll reset.
- [ ] No boot long task over 200 ms on a packaged build with a ~300-card board (re-measure after step 1).
