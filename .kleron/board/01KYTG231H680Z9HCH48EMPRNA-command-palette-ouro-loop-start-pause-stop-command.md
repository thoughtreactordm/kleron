---
taskId: 01KYTG231H680Z9HCH48EMPRNA
title: 'Command palette: Ouro loop start / pause / stop commands'
status: in-progress
priority: low
labels:
  - renderer
  - palette
  - ouro
workstream: WS16
workstreamId: WS16-5
workstreamDependsOn:
  - WS13
dependsOn:
  - 01KYTG1MJRH3HDH5Y6FSGMQ4S4
effort: low
order: 0
created: '2026-07-30T21:49:32.592Z'
updated: '2026-09-02T19:24:12.131Z'
---
**Agent:** _tbd_ (effort: low) · loop control without leaving the keyboard.

**Goal:** Loops can be started, paused, resumed and stopped from the command palette.

### Scope
- Add entries to the existing **command** mode group in `CommandPalette.vue` (`groups` computed, `:390`) — this does not need a new mode, unlike the wiki/kanban/artifact card.
- Source the loop list from the Ouro store / the same path backing `kleron_ouro_list_loops` and `kleron_ouro_list_runs`. Entries should be dynamic — one per loop for "Run", one per *active run* for pause/resume/stop.
- Actions map to the existing operations behind `kleron_ouro_run_loop`, `_pause_run`, `_resume_run`, `_stop_run`, `_kill_run`. Reuse the renderer path `OuroPanel.vue` uses; do not call MCP tools from the renderer.
- Label clearly enough to be unambiguous mid-flight: `Ouro: Run "nightly-lint"` / `Ouro: Pause run #12 (nightly-lint, iteration 4)`.
- `disabled: true` with a reason suffix when an action isn't valid for the run's current state, rather than hiding it — a missing entry reads as a bug.
- Stop vs kill: expose `stop` (graceful) in the palette. Only surface `kill` if it is already a first-class user action in `OuroPanel`; a destructive action behind a fuzzy search match is a bad default.

### Verify
- With a loop defined and no run active: "Run" appears, pause/stop do not (or appear disabled with a reason).
- Start a run from the palette → it appears in OuroPanel and the run entries become available.
- Pause / resume / stop each take effect and the palette entry set updates.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on the palette search-modes card (same file — land it second). Related to WS13 (Ouro). Branch `ws16/palette-ouro-commands`. Push → in-review.
