---
taskId: 01M7WMV7T7V1VRT2G91Z977XWJ
title: >-
  Wiki chrome and fixes: View menu, shortcuts, palette, tiers, broken-link
  confirm
status: backlog
priority: medium
labels:
  - p1
workstream: WS36
workstreamId: WS36-8
order: 8
created: '2026-11-20T14:12:56.260Z'
updated: '2026-11-20T14:12:56.260Z'
---
Spec: [[spec-wiki-absorbs-prose]] (P1.8, Existing bugs).

- Add a View-menu entry for Wiki, plus palette entries for focusing the panel, toggling the rail, new doc and search.
- Shortcuts: Ctrl+Shift+M moves from Prose to Wiki. Give the binding to Wiki now if Prose can take a temporary alternative, otherwise in WS36-15.
- Add metadata `tier` declarations for every Wiki sub-setting, so `modes.test.ts` stays green.
- Fixes:
  - Clicking a broken wikilink asks before creating a doc.
  - The read view's contents and metadata toggles save back to settings.
  - Update the stale `kleron_open_doc` description (it says Wiki hasn't shipped).
