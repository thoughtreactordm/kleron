---
taskId: 01M1QWSPYECFKG0VS2M0FKWDXW
title: Windowed message rendering + lazy older-page loading
status: in-review
priority: high
labels:
  - perf
  - chat
  - settings
workstream: WS20
workstreamId: WS20-9
dependsOn:
  - 01M1QWR46M5H42PB387M06YWEV
  - 01M1QWS83JZFF9TJ0JKB6X6V4C
effort: xhigh
order: 5
created: '2026-09-05T04:21:31.724Z'
updated: '2026-09-06T20:53:30.154Z'
---
Tier 2.5 + renderer side of Tier 3.8 in [[spec-chat-performance]]. The big long-chat win: stop mounting the entire history.

**Design decision (locked in spec)**: windowing, **not** true virtualization — virtualization fights dynamic heights, collapsible rounds, and stick-to-bottom. Virtua/TanStack stays a future option.

**Scope**
- Render only the last N messages (default ~50) in `ChatMessageList`; a "Show earlier messages" affordance expands in chunks.
- Hydration loads only the last page via the new `chatGetMessages` cursor; "Show earlier" fetches older pages and prepends. `state.hydrated` semantics shift from "everything in memory" to "tail in memory" — audit every consumer (streaming authority at `chat.ts:1382`, `:1919` etc.).
- Scroll anchoring: expanding upward must keep the previously-topmost message fixed in the viewport (no jump); stick-to-bottom untouched.
- Settings key for window size in `src/shared/settings/schema.ts` + control in the SettingsChat tab, plus command palette entry ("Show earlier messages") per standing policy.

**Acceptance**
- Jumbo conversation mounts ~50 message components instead of ~1,000; harness shows switch/first-paint time flat vs. conversation length; expanding earlier pages preserves scroll position; FTS search/replay flows still work.
