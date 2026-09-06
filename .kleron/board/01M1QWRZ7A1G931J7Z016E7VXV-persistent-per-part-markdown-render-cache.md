---
taskId: 01M1QWRZ7A1G931J7Z016E7VXV
title: Persistent per-part markdown render cache
status: in-progress
priority: high
labels:
  - perf
  - chat
  - markdown
workstream: WS20
workstreamId: WS20-6
dependsOn:
  - 01M1QWQXA7FHST4VB6M989ZA8F
effort: high
order: 0
created: '2026-09-05T04:21:07.433Z'
updated: '2026-09-06T20:02:08.657Z'
---
Tier 1.2 of [[spec-chat-performance]] — the quadratic streaming cost.

**Today**: `renderedTextHtml` (`src/renderer/src/composables/useMessageSegments.ts:165`) rebuilds its cache from scratch on every recompute, so **every text part in the message** re-runs markdown-it + Shiki (`utils/markdown.ts:89`) synchronously on every streamed token.

**Scope**
- Replace the local per-recompute maps with a persistent cache (WeakMap keyed by part object, validated by the part's current `text`), scoped to the composable instance. Only a part whose text actually changed (the streaming tail) re-renders; completed parts keep their HTML.
- Invalidate cleanly on theme change (`syncMarkdownTheme` swaps the Shiki theme — cached HTML must not go stale; hook the same signal `useThemeSync` drives).
- `fallbackContentHtml` stays lazy (only computed when the fallback branch renders).

**Acceptance**
- Harness shows `renderMarkdown` invocations during a stream are O(1) per flush (tail part only), not O(text parts); theme switch re-renders correctly; no visual diffs on the jumbo conversation.
