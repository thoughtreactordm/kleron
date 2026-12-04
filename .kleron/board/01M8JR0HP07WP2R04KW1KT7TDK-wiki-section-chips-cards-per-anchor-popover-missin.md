---
taskId: 01M8JR0HP07WP2R04KW1KT7TDK
title: 'Wiki section chips: cards per anchor, popover, missing-anchors footer'
status: in-review
priority: medium
labels:
  - v1
  - spine
  - ui
workstream: WS43
workstreamId: WS43-4
dependsOn:
  - 01M8JR06EKS53WE9T2C6697WWR
order: 2
created: '2026-11-29T04:11:33.439Z'
updated: '2026-12-03T22:16:31.115Z'
---
Spec: [[spec-spec-to-ship]] §v1 A, Wiki chips (K32).

Show, inside a spec, which cards cover each section.

- In the Wiki panel, read the kanban store for cards whose `specRef` points into the open doc, and group them by anchor.
- Render a `UBadge` chip beside each anchored heading or decision row, for example "3 cards · 1 in review". Show nothing for sections without cards.
- Clicking a chip opens a `UPopover` listing those cards. Each opens in the kanban slideout.
- A "Missing anchors" footer lists cited anchors that no longer resolve, so they are never silently dropped.
- Live-update on `kanban:changed`.
- Nuxt UI only, no scoped CSS. Check that it renders in both the reading view and the editor view, and record what happens in TipTap WYSIWYG (spec open question 3).
