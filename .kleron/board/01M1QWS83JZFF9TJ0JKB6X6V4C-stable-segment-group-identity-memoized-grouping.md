---
taskId: 01M1QWS83JZFF9TJ0JKB6X6V4C
title: Stable segment/group identity + memoized grouping
status: in-review
priority: high
labels:
  - perf
  - chat
workstream: WS20
workstreamId: WS20-7
dependsOn:
  - 01M1QWRZ7A1G931J7Z016E7VXV
effort: high
order: 19
created: '2026-09-05T04:21:16.529Z'
updated: '2026-09-06T19:59:52.732Z'
---
Tier 1.3 of [[spec-chat-performance]]. Same file as the markdown-cache card (`useMessageSegments.ts`) — serialized behind it.

**Today**
- The `segments` computed (`useMessageSegments.ts:67`) rebuilds the whole segment list per token and spreads fresh `{...part, count: 1}` objects for every tool-use — so every tool card's props change identity every flush.
- `groupRoundParts()` runs **inside the template** (`MessageParts.vue:157`), rebuilding groups on every render.
- Segment/group v-for keys are index-based (`MessageParts.vue:12`, `:157`, `:170`).

**Scope**
- Memoize segment construction so unchanged parts map to the *same* segment/wrapper objects across recomputes (structural sharing; only the tail segment may be new). Stop mutating spread-copies for the `count` condensation — derive counts without breaking identity.
- Move `groupRoundParts` into a cached computed/helper keyed by the round's parts identity.
- Replace index keys with stable keys (part identity/callId-derived).

**Acceptance**
- Vue devtools/harness shows tool cards and completed text segments do **not** re-render during a stream; round collapse, tool-use condensation badges, and diff-slice promotion behave identically on the jumbo fixture.
