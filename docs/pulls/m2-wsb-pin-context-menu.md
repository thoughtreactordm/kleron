# Add right-click "Pin to Chat" as alternative in each panel

**Branch:** `m2/wsb-pin-context-menu`
**Card:** https://www.notion.so/344735a359b281d3b2c0eaa9eeb55e82
**Phase:** M2 — Context-Aware | WS-B: Drag-to-Chat

## Summary

Add right-click "Pin to Chat" context menu items across all 7 panels as an alternative to drag-and-drop, plus a keyboard shortcut for terminal selections and a drop zone reset fix.

- **FileExplorer context menu** — Added "Pin to Chat" as the first item in both file and directory context menus, creating `file` cards with path and type metadata.
- **TerminalPanel context menu + shortcut** — Replaced native context menu handler with `UContextMenu` offering "Pin to Chat" (when selection exists), "Copy", and "Paste". Added `Ctrl+Shift+.` keyboard shortcut to pin terminal selections.
- **Timeline context menu** — Wrapped event rows in `UContextMenu` with "Pin to Chat" that creates `timeline-event` cards with full metadata (message, agent, timestamp, details).
- **GitPanel context menu** — Wrapped staged and unstaged file list items in `UContextMenu` with "Pin to Chat", creating `git-diff` cards. Also added drag and right-click support for recent commit hash links.
- **EditorPanel context menu** — Used `editor.addAction()` to add "Pin to Chat" to Monaco's native context menu, available when text is selected.
- **MarkdownPanel context menu** — Wrapped TipTap editor area in `UContextMenu` with selection-aware "Pin to Chat" that creates `file` cards with selected markdown text.
- **WellbeingPanel context menu** — Wrapped the stats section in `UContextMenu` with "Pin to Chat" that creates an `insight` card summarizing today's session stats.
- **Drop zone fix** — Added a document-level `dragend` listener to `ContextCardStrip` so the "dropping" visual state resets when the user moves away without dropping.

## Files Changed

- `src/renderer/src/components/FileTreeNode.vue` — Added "Pin to Chat" items to existing file and directory context menus
- `src/renderer/src/components/TerminalTab.vue` — Replaced native contextmenu with UContextMenu, added Pin to Chat + Ctrl+Shift+. shortcut
- `src/renderer/src/components/Timeline.vue` — Wrapped event rows in UContextMenu with Pin to Chat
- `src/renderer/src/views/VersionControl.vue` — Wrapped staged/unstaged file rows and recent commit hashes in UContextMenu with Pin to Chat + drag support
- `src/renderer/src/components/code/CodeTab.vue` — Added Monaco editor action for Pin to Chat on selections
- `src/renderer/src/components/panels/MarkdownPanel.vue` — Wrapped editor in UContextMenu with selection-aware Pin to Chat
- `src/renderer/src/components/panels/WellbeingPanel.vue` — Wrapped stats section in UContextMenu with Pin to Chat
- `src/renderer/src/components/chat/ContextCardStrip.vue` — Added document-level dragend listener to reset drop zone state

## Test Plan

- [ ] Right-click a file or folder in FileExplorer → "Pin to Chat" appears → click it → card appears in strip
- [ ] Select text in Terminal → right-click → "Pin to Chat" appears → click it → terminal-output card appears
- [ ] Press `Ctrl+Shift+.` with a terminal selection → card is pinned
- [ ] Right-click a timeline event row → "Pin to Chat" appears → click it → timeline-event card appears
- [ ] Right-click a staged or unstaged file in GitPanel → "Pin to Chat" appears → click it → git-diff card appears
- [ ] Right-click a recent commit hash in GitPanel → "Pin to Chat" appears → click it → git-diff card with commit info appears
- [ ] Select code in EditorPanel → right-click → "Pin to Chat" appears in Monaco menu → click it → code-selection card appears
- [ ] Select text in MarkdownPanel → right-click → "Pin to Chat" appears → click it → file card appears
- [ ] Right-click the stats section in WellbeingPanel → "Pin to Chat" appears → click it → insight card appears
- [ ] All created cards appear immediately in ContextCardStrip
- [ ] Drag an item over the drop zone, move away without dropping → drop zone visual state resets correctly
