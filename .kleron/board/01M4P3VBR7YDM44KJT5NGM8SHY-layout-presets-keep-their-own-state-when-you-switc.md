---
taskId: 01M4P3VBR7YDM44KJT5NGM8SHY
title: >-
  Layout presets keep their own state when you switch away, plus a "Reset
  current preset" action
status: todo
priority: medium
labels:
  - layout
  - presets
  - chat
  - found-in-ws21-qa
  - alpha14
triageKind: suggestion
workstream: WS9
order: 126
created: '2026-10-11T18:33:22.438Z'
updated: '2026-11-29T20:30:53.344Z'
---
**Found in:** WS21 phase 3 QA (test T4d), build 0.26.0-alpha14 (`91e0f267`). This is not a regression and not part of WS21; it is how the build has always worked, and the tester expected something different.

## Problem

Switching layout presets throws the layout you are leaving away. Going Agentic, then Orchestration, then back to Agentic does not bring back your Agentic arrangement or the chat that was open in it. The multi-panel layout resets to the Agentic template, and the chat zone shows whatever conversation is current or newest (in the QA run, the Gemini chat). Anything you arranged in one preset is lost the moment you pick another.

The tester's expectation: each preset keeps its own working state. Leave Agentic, change things in Orchestration, come back to Agentic, and Agentic is exactly as you left it. Switching between presets should be free of cost.

## How it works today (from reading the alpha14 source)

All in `src/renderer/src/stores/layout.ts`:

- `applyPreset(name)` (~line 1128) closes pop-outs, remembers the preset name, then calls `buildPreset`, which clears the dock (`api.clear()` inside `buildTopology`) and rebuilds the preset's fixed topology from `PRESET_TOPOLOGIES`. Nothing about the layout being left is saved under its preset name.
- There is one layout snapshot per mode (and project): `persistLayoutNow()` (~line 1782) writes `api.toJSON()` through `writeSnapshot(workspaceMode, state, projectPath)`. `activePresetByMode` only records which preset name is active, not a per-preset layout.
- After the rebuild, `repairChatPanels` (~line 631) seeds the chat zone from `peekChatZoneConvId()`, which is `chat.currentConversationId` or the newest conversation. That is why the chat zone changes on a switch.
- The only presets that restore a stored layout are custom ones: `saveCustomPreset` writes the dock JSON into the `customLayoutsKey(mode)` setting and `applyCustomPreset` restores it with `api.fromJSON`.
- Re-picking the active preset rebuilds it. Runbooks use that on purpose ("to undo a broken layout, re-pick the current preset"; WS21 final pass R1 and T8, and the edge-rail PR checks).

## Proposal

1. **Per-preset working state.** When the user switches away from a preset (built-in or custom), save the live layout under that preset's name (per workspace mode and per project). When they switch to a preset that has saved state, restore it instead of rebuilding the template. A preset with no saved state builds its template as now.
2. **Reset action.** Add "Reset current preset" to the header preset dropdown (the one labelled with the active preset's name, `TopMenu.vue` ~line 730). It discards the saved state for the active preset and rebuilds it from its baseline: the fixed template for a built-in, the saved snapshot for a custom preset. Optionally a "Reset all presets".
3. **Re-pick behaviour.** Picking the already-active preset should do nothing (or just focus it). Resetting becomes the explicit action. The runbooks and any docs that say "re-pick to rebuild" need updating.

## Design points to settle

- **Two layers for custom presets.** A custom preset has a saved baseline (what "Save current layout" stored) and a working state (what you did after loading it). Reset goes back to the baseline. Decide whether "Save current layout" overwrites the baseline and clears the working state.
- **Where the state lives.** Reuse the v3 snapshot storage in `layoutStorage` (keyed by mode and project) with a per-preset slot, or keep it beside the custom layouts in settings. Existing single snapshots migrate to become the state of the currently active preset. Check the snapshot version handling and what happens on a downgrade.
- **Chat zone.** Restoring a saved layout restores the chat panels and which conversation sat in the zone. If that conversation was deleted since, `repairChatPanels` already prunes the panel and reseeds the zone; confirm that path with restored state. `lockChatZone` and `syncChatZoneConvId` must run after a restore, as they do after a rebuild.
- **Center-role flip (R1 in the WS21 final pass).** Restoring several chat panels interacts with how the chat zone is chosen (first chat panel in Dockview's order). If the R1 fix card stores the center group's id with the layout, this card should store it per preset too.
- **Panels that no longer exist.** Saved state can reference panels that were retired or are unavailable (`panelAvailable`, `referencesUnknownPanel`, `dropUnavailablePanels`). Restore must drop them the way `applyCustomPreset` does and fall back to the template if the saved state is unusable.
- **Pop-outs and edge rails.** `closeAllPopouts` runs on every switch today; decide whether pop-out membership is part of saved state (probably not: restore them docked). Auto-hide edges are restored by `restoreAutoHideEdges`; saved state must carry them or reapply them. The edge-rail rule from the `fix/edge-group-placement` PR (rails hold only seeded or user-placed panels) must still hold after a restore.
- **Running sessions.** Removing a chat panel on a preset switch does not stop its session (T4d log: no `stop`, `stop-cascade` or `end-command` during the switches, and the ping ran to its natural end). Keep that. Restoring a panel for a conversation that is streaming or parked should reattach to it, not start a new one.
- **Workspace mode.** Chat Mode and Editor Mode each have their own preset set (`presetsForMode`) and their own state. Switching mode (the `layoutFlipInProgress` path) must not clobber per-preset state.
- **Discoverability.** The dropdown should show which presets hold saved state, or at least have Reset enabled only when there is something to reset.

## Acceptance criteria

- Arrange Agentic (move, close, add panels, change the chat zone conversation), switch to Orchestration, change it, switch back to Agentic: the Agentic arrangement and chat zone conversation are exactly as left. Same in the other direction, and across an app restart.
- A preset never visited shows its template.
- "Reset current preset" returns the active preset to its baseline and clears its saved state; the other presets keep theirs.
- Re-picking the active preset does not change the layout.
- A deleted conversation, a retired panel type or a corrupt saved state falls back cleanly (template or reseeded chat zone) without a blank dock.
- No session is stopped or restarted by switching presets, with or without the Antigravity `endCommandsOnClose` setting (T4d must still pass).
- Unit tests for save-on-leave, restore, reset, migration of the existing single snapshot, and the fallback cases; extend `layoutStorage` tests for the per-preset slots.
- Update the runbook steps that rely on "re-pick to rebuild" (WS21 final pass R1, edge-rail T8) to use Reset.

## Out of scope

Naming or reordering presets, sharing layouts between projects, syncing state across machines.

## Evidence

WS21 phase 3 QA, T4d, 2026-10-11 (screen recording `docs/media/ws21_phase3_t4d_testing.mp4`; results in the final-pass runbook).
