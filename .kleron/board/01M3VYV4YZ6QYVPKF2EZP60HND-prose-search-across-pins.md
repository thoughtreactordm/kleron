---
taskId: 01M3VYV4YZ6QYVPKF2EZP60HND
title: Prose search across pins
status: in-review
priority: medium
labels:
  - renderer
  - main
  - prose
  - search
workstream: WS27
workstreamId: WS27-7
dependsOn:
  - 01M3VYTQZVQD95J9J2B5E3S5Q0
effort: medium
order: 1
created: '2026-10-01T14:45:37.372Z'
updated: '2026-10-01T18:57:39.760Z'
---
**Agent:** _tbd_ (effort: medium) · Full-text search scoped to pinned folders. Spec: [[spec-prose-panel]] (D11).

**Goal:** A search box at the top of the navigator that finds docs by title and content across every pin.

### Scope
- Audit the existing search before building anything: the wiki search (`kleron_wiki_search` / `WikiSearchPopover`) and any Explorer or ripgrep search in main. Reuse the scoring and the backend, widened to arbitrary roots. No parallel search engine.
- Results list: title, path breadcrumb (pin label / subfolder), highlighted excerpt. Enter opens the doc and scrolls to the first match.
- Debounced queries; cancel in-flight searches on a new keystroke.
- Shortcut to focus the search (e.g. Ctrl+Shift+F while Prose is focused; check for collisions) plus a palette entry.

### Acceptance
- Searching a phrase that appears only in a doc's body in a non-PM-root pin finds it.
