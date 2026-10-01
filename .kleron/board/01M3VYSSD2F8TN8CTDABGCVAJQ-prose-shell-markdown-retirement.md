---
taskId: 01M3VYSSD2F8TN8CTDABGCVAJQ
title: Prose shell + Markdown retirement
status: in-progress
priority: high
labels:
  - renderer
  - prose
  - dockview
workstream: WS27
workstreamId: WS27-1
effort: high
order: 3
created: '2026-10-01T14:44:52.767Z'
updated: '2026-10-01T14:54:59.978Z'
---
**Agent:** _tbd_ (effort: high) · Rename the Markdown panel to Prose, remove Kick Off/Remote, and lay out the three-column shell. Spec: [[spec-prose-panel]] (D1, D2, D17, Layout).

**Goal:** A `prose` panel that does everything Markdown does today (minus Kick Off, Auto/Confirm and Remote) inside a `USplitter` three-column layout with collapsible placeholder rails. Existing layouts, pop-outs and shortcuts keep working.

### Scope
- Panel id `markdown` → `prose`, component `markdownPanel` → `prosePanel`: `src/shared/panels.ts`, `PanelHost.vue`, `PopoutShell.vue`, `src/shared/shortcuts.ts` (`markdown.toggle` → `prose.toggle`, keep Ctrl+Shift+M), `src/shared/menuSchema.ts`, palette `view:markdown` / `panel:focus-markdown`, `usePanelCatalog.ts`.
- Alias the old id in saved layouts, custom presets and pop-out state, so a stored `markdown` panel resolves to `prose`.
- Rename `MarkdownPanel.vue` → `ProsePanel.vue`, `stores/markdown.ts` → `stores/prose.ts` (keep the `MarkdownDoc` shape for now), `useMarkdownPanel` → `useProsePanel`, `useMarkdownFiles` → `useProseFiles`; update every caller (`useFileOpen`, `useWikiPanel`, `Chat.vue`, `ChatPermissionPrompt.vue`, `TopMenu.vue`, `FileExplorer.vue`, `useKickoff`).
- Delete `SpecToolbar.vue`'s Auto/Confirm, Remote and Kick Off. Keep the formatting toolbar (move it into a Prose toolbar component). Remove the `source: 'spec'` branch in `useKickoff.ts` and the `useSpecStore` / `useSpecFiles` aliases.
- Shell: `USplitter` with left (navigator placeholder), centre (tabs + `UEditor`) and right (TOC placeholder). Settings `prose.rails.navigator` and `prose.rails.toc` (lite), wired into the settings tab.
- `registerSelectionProvider('markdown')` → `'prose'` (check consumers).

### Acceptance
- An existing layout containing the old Markdown panel restores as Prose.
- Ctrl+Shift+M, View menu and palette all open Prose.
- No reference to Kick Off/Remote remains in the panel; card kickoff still works.
- `npm run lint && npm run typecheck` pass.
