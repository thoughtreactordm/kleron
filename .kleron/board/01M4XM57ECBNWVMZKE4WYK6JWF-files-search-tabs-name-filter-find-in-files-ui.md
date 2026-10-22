---
taskId: 01M4XM57ECBNWVMZKE4WYK6JWF
title: 'Files | Search tabs, name filter, Find in Files UI'
status: in-review
priority: medium
labels:
  - explorer
  - search
  - ui
workstream: WS29
workstreamId: WS29-12
dependsOn:
  - 01M4XM42HE2T9S4VR0NWZS8DC4
  - 01M4XM3V31J3AQ6WHTWF4H3QHH
order: 11
created: '2026-10-14T16:33:03.946Z'
updated: '2026-10-22T16:51:55.506Z'
---
Spec: [[spec-explorer-overhaul]] (D5, Layout, Name filter).

- A `UTabs` strip at the top of the Explorer: **Files** | **Search**. The panel-header actions (Add Folder, Toggle Ignored) stay on the strip's trailing side.
- **Files tab name filter:** a `UInput` above the tree that matches the full per-root file list (`fs:listAllFiles`, cached and invalidated by the fs watcher). Matching paths show with their ancestors force-expanded and the match highlighted. Esc clears it and restores the previous expanded state.
- **Search tab:** a query `UInput` with toggle buttons for case / whole word / regex, plus collapsible include and exclude glob inputs. Debounced live search against the ripgrep service, showing streamed results grouped by file (collapsible, with per-file counts and the match highlighted in the preview line) and a "N results in M files" summary with a truncation notice. In multi-root workspaces, group by root first.
- Clicking a result opens the EditorPanel at that line and column with the match selected. Context menu: Copy Path, Pin to Chat.
- `explorer:find-in-files` (Ctrl+Shift+F) reveals the Explorer, switches to Search and prefills it from the editor selection. Make sure the shortcut doesn't collide with an existing binding.
- Persist the last-used tab and search options per window.
- Everything stays in Nuxt UI primitives: no scoped CSS.
