---
taskId: 01M1QWQXA7FHST4VB6M989ZA8F
title: 'Perf harness: jumbo chat fixture + timing marks'
status: in-review
priority: high
labels:
  - perf
  - dx
workstream: WS20
workstreamId: WS20-1
effort: high
order: 8
created: '2026-09-05T04:20:32.710Z'
updated: '2026-09-05T04:39:02.737Z'
---
Tier 0 of [[spec-chat-performance]] — measurement foundation so every later card proves its win.

**Scope**
- Dev-only seeding script/command that populates `chat.db` with a synthetic jumbo conversation (~1,000 messages: markdown with fenced code blocks, multi-part tool rounds, thinking parts, diff cards) plus ~50 sibling conversations so the summaries query is realistic.
- `performance.mark/measure` instrumentation behind a dev flag around: delta ingestion (`appendPart`), conversation hydration (`hydrateConversation`), and first-paint of the message list. Log a compact table to console.
- Zero production overhead (tree-shaken or flag-gated).

**Acceptance**
- One command seeds the fixture into a scratch project.
- Timings visible for boot-hydrate, conversation switch, and per-flush streaming cost on the jumbo conversation.
