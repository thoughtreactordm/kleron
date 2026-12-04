---
taskId: 01M8JR06EKS53WE9T2C6697WWR
title: Anchor resolution + Obsidian block-id writer in WikiService
status: in-review
priority: high
labels:
  - v1
  - spine
workstream: WS43
workstreamId: WS43-2
dependsOn:
  - 01M8JR00RE2FBN81G9YSCPY8AH
order: 0
created: '2026-11-29T04:11:21.937Z'
updated: '2026-12-02T21:09:06.442Z'
---
Spec: [[spec-spec-to-ship]] §v1 A, Anchors (K40).

Resolve `specRef` anchors to positions in a spec, and mint stable ids for them.

- Resolve `doc#H21`-style decision ids to their table row (first cell matches the id), and `doc#^id` to the block carrying `^id`.
- `ensureAnchor(doc, sectionHeading)`: when a card cites a section with no id, append `^<slug>` to that heading line through `WikiService`. The slug comes from the heading text, with a numeric suffix on collision. Never rewrite existing ids.
- Return a structured result (`{ found, line, kind: 'decision' | 'block', excerpt }`) for the chips, the pickers and the context injection.
- Stay Obsidian-compatible: `[[spec-x#^id]]` must open in Obsidian.
- Tests: decision rows, block ids, collisions, a missing anchor, a renamed heading that keeps its block id.
