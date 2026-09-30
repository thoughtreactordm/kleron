---
taskId: 01KV8HNEPN5859MXRRQ8PV3EZH
title: Context menu audit + Nuxt UI global fallback
status: in-review
priority: high
labels:
  - renderer
  - ux
  - menu
workstream: WS12
workstreamId: WS12-1
effort: medium
order: 4
created: '2026-06-16T15:44:10.453Z'
updated: '2026-09-28T20:15:04.045Z'
---
**Agent:** _tbd_ (effort: medium) · Audit plain-DOM surfaces for missing context menus; ship a renderer-side Nuxt UI global fallback (copy/cut/paste/select-all).

**Goal:** Copy/paste "feels broken" — native right-click expectation unmet on plain DOM. Ship a global Nuxt UI fallback menu on plain DOM surfaces (chat, wiki, panels, inputs/textareas). Monaco/xterm/webview keep their native menus (audit may spawn follow-ons for them).

### Scope
- Audit existing UContextMenu usage: `src/renderer/src/components/FileTreeNode.vue:4-112`, `src/renderer/src/components/panels/MarkdownPanel.vue:36-38`, plus TerminalTab/ChatSidebar — note how the native menu is/ isn't suppressed.
- Plain-DOM gaps: `src/renderer/src/components/panels/chat/Chat.vue:136,308-387` (chat input), wiki panels, file-explorer rename inputs, settings inputs.
- Create `src/renderer/src/composables/useGlobalContextMenu.ts` (or a root handler in `App.vue`) catching right-click on plain DOM, suppressing native, showing the Nuxt UI fallback: Copy, Cut, Paste, Select All (clipboard ops via the Clipboard API; disable when no selection / not editable).
- Exclude Monaco, xterm, webviews (own menus).

### Verify
- Right-click chat input / wiki / rename input → fallback menu with working copy/cut/paste/select-all; Monaco + xterm right-click unchanged.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Audit may spawn follow-ons (Monaco/xterm/webview, richer context-sensitive menus). Push → in-review. Context: [[pre-1-0-backlog-triage]].
