---
taskId: 01M7WMV4BBEVXCY50RE30XHH0Y
title: Wiki typed properties editor in the read-mode metadata rail
status: backlog
priority: low
labels:
  - p1
workstream: WS36
workstreamId: WS36-7
order: 7
created: '2026-11-20T14:12:52.713Z'
updated: '2026-11-20T14:12:52.713Z'
---
Spec: [[spec-wiki-absorbs-prose]] (P1.7).

- Replace the plain key/value `WikiFrontmatter.vue` with the typed `ProseProperties.vue` (tag input, date, checkbox, text). Move or generalise it; don't copy it.
- Writes go through `extra` so foreign frontmatter keys still round-trip verbatim. `title`, `created` and `updated` stay owned by `WikiService`.
- Filtering the tree by tag or status is out of scope (later).
