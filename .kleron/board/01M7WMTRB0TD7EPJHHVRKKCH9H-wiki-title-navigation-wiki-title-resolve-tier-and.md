---
taskId: 01M7WMTRB0TD7EPJHHVRKKCH9H
title: 'Wiki title navigation: wiki-title resolve tier and title-first labels'
status: backlog
priority: high
labels:
  - p1
workstream: WS36
workstreamId: WS36-4
order: 4
created: '2026-11-20T14:12:40.414Z'
updated: '2026-11-20T14:12:40.414Z'
---
Spec: [[spec-wiki-absorbs-prose]] (D3, Title navigation).

- Add a `wiki-title` tier to `WikiService.resolveTarget` with the order wiki filename → **wiki title** → card filename → card title → ULID prefix. Add `wiki-title` to `WikiResolveVia` in `shared/wiki.ts`. Within the tier, keep the newest-wins rule with `ambiguous` losers.
- Mirror that order in the renderer resolvers: `useWikiIndex`, `markdownWikilink`, `wikiCompletionMatching`.
- Completion should match on titles and insert `[[name|Title]]`.
- Tabs and the read-view header label by title.
- Add tests in `WikiService.test.ts`, `useWikiIndex.spec.ts` and `wikiCompletionMatching.spec.ts`, including the case where a title collides with another doc's filename.

Independent of WS36-1..3.
