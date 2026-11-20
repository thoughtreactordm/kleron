---
taskId: 01M7WMVDKT6C1GX7AM51VJ4C3M
title: Wiki image paste/drop into vault assets/
status: backlog
priority: low
labels:
  - p2
workstream: WS36
workstreamId: WS36-10
order: 10
created: '2026-11-20T14:13:02.200Z'
updated: '2026-11-20T14:13:02.200Z'
---
Spec: [[spec-wiki-absorbs-prose]] (P2.10).

- Pasting or dropping an image into a Wiki doc writes it to `.kleron/wiki/assets/` and inserts a relative link. Port `useProseImages`; don't duplicate it.
- The read view renders vault-relative images.
- For pinned (non-linked) docs, use the pin folder's own `assets/`, as Prose did.
