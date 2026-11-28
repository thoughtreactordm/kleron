---
taskId: 01M7WMTB9HS1JCTCW8A98Z203M
title: 'Wiki navigator store: wiki.json, prose.json migration, one recents store'
status: backlog
priority: high
labels:
  - p1
workstream: WS36
workstreamId: WS36-1
order: 1
created: '2026-11-20T14:12:27.055Z'
updated: '2026-11-20T14:12:27.055Z'
---
Spec: [[spec-wiki-absorbs-prose]] (D4).

- Add `.kleron/wiki.json` for favorites, manual order and pins. Reuse the `shared/prose.ts` config shape and parser (`version/pins/favorites/order`), with the vault as an implicit root, and generalise rather than fork. Do the same with `ProseConfigService` in main.
- Migrate `.kleron/prose.json` once (pins → Pinned, favorites, order), then remove it. Make the migration idempotent.
- Move Wiki recents out of localStorage into a single store. Pick one between this file and the existing recents mechanism, and drop the other.
- Keep writes idempotent (content signatures) so git-tracked churn stays low.

**Done when:** `wiki.json` round-trips, the migration has tests, and recents have one source.
