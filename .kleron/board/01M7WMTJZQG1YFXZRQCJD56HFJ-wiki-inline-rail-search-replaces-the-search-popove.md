---
taskId: 01M7WMTJZQG1YFXZRQCJD56HFJ
title: Wiki inline rail search replaces the search popover
status: backlog
priority: medium
labels:
  - p1
workstream: WS36
workstreamId: WS36-3
order: 3
created: '2026-11-20T14:12:34.932Z'
updated: '2026-11-20T14:12:34.932Z'
---
Spec: [[spec-wiki-absorbs-prose]] (P1.3).

- Put a search input at the top of the navigator rail. While you type, results replace the sections and show a breadcrumb plus an excerpt with the matches highlighted (`ProseSearch.vue`, `proseMatch.ts`). Arrow keys, Enter and Esc work. Ctrl-click opens a new tab.
- Opening a result jumps to the match and centres it.
- Both panels already share `shared/textSearch.ts`, so reuse it. Delete `WikiSearchPopover.vue`.
- Fix the placeholder, which promises board cards. Either search cards too or change the copy.

**Depends on:** WS36-2.
