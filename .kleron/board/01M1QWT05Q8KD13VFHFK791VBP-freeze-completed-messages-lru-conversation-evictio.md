---
taskId: 01M1QWT05Q8KD13VFHFK791VBP
title: Freeze completed messages + LRU conversation eviction
status: in-progress
priority: medium
labels:
  - perf
  - chat
  - memory
workstream: WS20
workstreamId: WS20-10
dependsOn:
  - 01M1QWRRX8QT7VEGHCQAHEYA8G
  - 01M1QWSPYECFKG0VS2M0FKWDXW
effort: high
order: 0
created: '2026-09-05T04:21:41.174Z'
updated: '2026-09-06T20:53:32.455Z'
---
Tier 2.6–2.7 of [[spec-chat-performance]]. Shrink the reactive graph and stop unbounded memory growth.

**Today**: every message in every hydrated conversation is a deeply-reactive proxy tree, and `convStates` (`chat.ts:395`) never evicts — memory and dep-tracking grow with every conversation visited.

**Scope**
- On turn completion and on hydration from DB, `markRaw`/freeze message objects so only the in-flight streaming message is reactive. Completion-time injections (plan enhance, diff card, MCQ/binary-choice at `chat.ts:904–921`) must run **before** freezing; later changes happen by wholesale replacement of the message entry.
- LRU-evict hydrated `convStates` beyond the ~3 most recently focused (never a streaming or draft conversation); re-selection re-hydrates via the paginated read.
- Multi-panel note: eviction must respect conversations bound to open chat panels (WS17 topology) — a mounted panel's conversation counts as "in use".

**Acceptance**
- Heap snapshot after visiting 10 conversations shows only ~3 retained; streaming, replay, plan/diff cards, and permission prompts all behave identically; existing multiInstance/selection store tests pass.
