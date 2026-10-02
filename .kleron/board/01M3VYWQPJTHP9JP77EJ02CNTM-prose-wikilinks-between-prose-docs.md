---
taskId: 01M3VYWQPJTHP9JP77EJ02CNTM
title: 'Prose: [[wikilinks]] between prose docs'
status: backlog
priority: low
labels:
  - renderer
  - main
  - prose
  - backlog
workstream: WS27
workstreamId: WS27-16
dependsOn:
  - 01M3VYTZMT6SDF0PAG900E4ZAB
order: 127
created: '2026-10-01T14:46:29.327Z'
updated: '2026-10-01T14:46:29.327Z'
---
**Agent:** _tbd_ · Deferred from v1. Spec: [[spec-prose-panel]] (Out of scope).

**Goal:** Obsidian-style `[[links]]` across pinned folders: `[[` autocomplete, click to follow, backlinks, and rename-safe link updates (including inbound links when a doc moves, which v1 file operations skip).

### Notes
- Reuse the wiki's link machinery (`markdownWikilink.ts`, `wikiResolveLink`, `wikiGetBacklinks`, wiki completion in `MarkdownEditor`). Generalize it to arbitrary roots instead of forking it.
- Needs a TipTap node/mark for wikilinks that round-trips through the fidelity guard.
