# Phase 2.9 — QoL Polish Pass #2 (GSD)

**Branch:** `phase2.9/gsd`
**Phase:** Phase 2.9 — QoL Polish Pass #2

## Summary

Implements four workstream items from Phase 2.9: terminal splits/pane group refactor, terminal tab naming (manual + Ollama heuristic), Insights Mode (Ollama-powered file analysis in the explorer), and Ollama-assisted commit draft generation. Closes out the phase with layout polish to fix resize handle positioning and bottom-clipping regressions introduced during the drag-resize refactor.

### 01-03 — Terminal Splits & Pane Group Refactor

- Refactored `TerminalPanel.vue` to a single-pane component and extracted `TerminalPaneGroup.vue` to manage multi-pane layouts.
- Replaced the old `TerminalPanel` usage in `App.vue` with `TerminalPaneGroup`.
- Applied CSS wrapper padding for xterm (xterm 5.3.0 lacks `ITerminalOptions.padding`).

### 01-04 — Terminal Tab Naming

- Added `manualTitle` field to `TerminalTab` type for user-assigned names.
- Created `terminalTitleParser` utility for heuristic title extraction from shell output.
- Wired heuristic and Ollama tab naming into the terminal store.
- Added double-click inline rename to terminal tabs.

### 01-05 — Insights Mode

- Created `InsightsStore` (Pinia) with persistence for per-file Ollama analysis results.
- Created `InsightsPopover.vue` — per-file query popover wired to the Ollama local LLM endpoint.
- Wired `InsightsPopover` into `FileExplorer`; added filtering and highlight decorations to `FileTreeNode`.
- Replaced text string for local LLM model selection in settings with a proper select control.
- Added 60s timeout to Ollama calls and surface all failure modes (connection refused, timeout, bad JSON).
- Fixed: double-toggle `@click` on sparkles button, `git ls-files` used to respect `.gitignore` in file listing, auto-expand tree on results, close popover on success, functional clear button.

### 01-06 — Commit Draft with Ollama

- Added `git:stagedDiff` IPC handler (main) and preload bridge.
- Added "Draft with Ollama" button to the commit textarea in the VC panel.

### Layout & Explorer Polish

- Fixed bottom clipping in the file explorer by hoisting the scroll container out of `UContextMenu`.
- Collapsed the tree on Insights clear.
- Wrapped `UDashboardGroup` in a positioned div to clear `BottomBar` z-index stacking.
- Replaced `UDashboardGroup`/`UDashboardPanel` with a unified drag-resize pattern using a flex sibling resize handle.
- Moved the resize handle outside the panel as a flex sibling to fix handle positioning regression.

## Files Changed (representative)

- `src/renderer/src/components/TerminalPaneGroup.vue` — new multi-pane terminal container
- `src/renderer/src/components/TerminalPanel.vue` — refactored to single-pane
- `src/renderer/src/utils/terminalTitleParser.ts` — heuristic tab title extraction
- `src/renderer/src/stores/insights.ts` — Insights Pinia store
- `src/renderer/src/components/InsightsPopover.vue` — per-file Ollama analysis popover
- `src/renderer/src/components/FileExplorer.vue` — Insights wiring, resize handle, layout fix
- `src/renderer/src/components/FileTreeNode.vue` — insights highlight and filter decorations
- `src/renderer/src/components/vc/CommitPanel.vue` — Draft with Ollama button
- `src/main/index.ts` — `git:stagedDiff` IPC handler
- `src/preload/index.ts` / `index.d.ts` — `git:stagedDiff` preload bridge
- `src/renderer/src/App.vue` — TerminalPaneGroup integration, layout fixes
