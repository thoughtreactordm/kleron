---
taskId: 01M3HZE76SR57T8JCFWDZ6JYHN
title: "Applying a layout preset with a chat panel open corrupts the dock grid; workbench goes grey and recovery fails"
status: done
priority: urgent
labels:
  - bug
  - layout
  - production-only
triageKind: bug
order: 0
created: '2026-09-27T17:43:37.945Z'
updated: '2026-09-28T15:00:00.000Z'
---
Found in prod-build QA (B0 main 0.23.2, 2026-09-27). Diagnostics: `%APPDATA%/Kleron/logs/diagnostics.jsonl`; the findings were checked against the log by a second model (gemini-3.8-high).

### Symptoms
In S4, while trying to open a terminal, the tester switched from chat to the editor and picked a layout preset. The whole workbench went dark grey and empty. A toast said "Layout could not be restored — Choose a layout from the preset menu". Picking a different preset did not help, so the app had to be closed.

### Evidence
- `17:20:00.147Z` and `17:20:03.741Z` vue:error in `<DropdownMenuItem>`: `dockview: panel with id chat:56a86056-08c2-4f67-8e50-0fb8f880b712 already exists`. Call chain: `applyPreset → buildPreset → buildTopology → addGroupPlacement → DockviewApi.addPanel`.
- `17:20:11Z` to `17:21:29Z`: six cycles (24 lines) of `[layout] snapshot restore failed … Invalid grid element` → `restore failed` → `dock empty after restore, building default preset` → `default preset failed too Error: Invalid grid element`.
- `17:20:20.071Z` and `17:21:27.986Z` vue:error `Invalid grid element`, stack `indexInParent → getGridLocation → Gridview.remove → doRemoveGroup → DockviewComponent.clear → buildTopology → buildPreset`.
- The renderer did not crash; the window stayed alive with an empty dock.
- After the restart, `17:23:05.101Z` logged `snapshot restore failed … restored layout has no panels`. That means the broken, empty layout had been saved. It then fell back to the default layout (`dock healthy after mount`).

### Suspected cause
`buildTopology` re-adds panels that are already mounted, here the live `chat:<conversationId>` panel, without removing or reusing them first. The addPanel throw leaves the dockview Gridview half-built. After that, `clear()` / `removeGroup` throw `Invalid grid element`, so both the restore path and the default-preset fallback fail on the same corrupted instance.

### Repro
1. Packaged build: open a project and start a chat conversation so a `chat:<id>` panel is open.
2. Switch to the editor view.
3. Open the layout preset menu and pick a preset. Retry with other presets.

### Acceptance
- [ ] Applying a preset while panels are open reuses or moves them and never double-adds.
- [ ] If the grid gets corrupted, recovery rebuilds a fresh dockview instance instead of calling `clear()` on the broken one.
- [ ] A layout with no panels is never saved as the snapshot.
- [ ] A regression test covers applying every preset while a chat panel is open.

Related: panel-availability / "layout snapshot restore: drop unavailable panels" (01M37NYMQ61EXPDW0ZKSRNB4B3).

## Resolution (2026-09-28)

Fixed by #114 (`fix(layout): stop the chat-zone safety net re-adding panels mid-rebuild`), merged into `0-24-0-integration`.
