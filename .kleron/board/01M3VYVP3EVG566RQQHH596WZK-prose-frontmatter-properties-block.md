---
taskId: 01M3VYVP3EVG566RQQHH596WZK
title: Prose frontmatter properties block
status: in-review
priority: medium
labels:
  - renderer
  - prose
  - frontmatter
workstream: WS27
workstreamId: WS27-10
dependsOn:
  - 01M3VYTGXBBEF3QAXKNBVPSPND
effort: medium
order: 0
created: '2026-10-01T14:45:54.923Z'
updated: '2026-10-01T20:03:42.962Z'
---
**Agent:** _tbd_ (effort: medium) · An editable Obsidian/Notion-style properties header. Spec: [[spec-prose-panel]] (D6).

**Goal:** YAML frontmatter shows as an editable key/value block above the body, and round-trips exactly.

### Scope
- Parse with the same frontmatter parser the Wiki uses (`WikiFrontmatter` / `WikiReadView`). Reuse the `WikiFrontmatter` display, extended with an editable mode (or a shared component both use). No second parser.
- Edit: add/remove property, rename key, edit value (string, number, bool, list/tags via `UInputTags`, date). Unknown or complex YAML values are shown read-only with an "Edit in source" hint.
- Serialization preserves key order. If a doc has YAML comments or anchors, the block is read-only so they aren't lost (the fidelity guard covers it).
- Editing properties counts as a real edit for autosave.

### Acceptance
- Adding a `tags` property and reopening the doc shows the tags. A file with untouched frontmatter stays byte-identical.
