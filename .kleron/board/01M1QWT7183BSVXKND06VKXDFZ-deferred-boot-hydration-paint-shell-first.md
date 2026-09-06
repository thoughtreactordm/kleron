---
taskId: 01M1QWT7183BSVXKND06VKXDFZ
title: Deferred boot hydration (paint shell first)
status: in-progress
priority: medium
labels:
  - perf
  - boot
  - chat
workstream: WS20
workstreamId: WS20-11
dependsOn:
  - 01M1QWRAD3K8ARM4GEZAQV8N1P
  - 01M1QWSPYECFKG0VS2M0FKWDXW
effort: medium
order: 0
created: '2026-09-05T04:21:48.199Z'
updated: '2026-09-06T21:12:08.236Z'
---
Tier 3.9 of [[spec-chat-performance]]. Kill the startup cost + jitter from preloading the previous chat.

**Today**: `init()` (`src/renderer/src/stores/chat.ts:1380` area) **awaits** `switchConversation(lastId)` → full-history fetch + full mount before the app settles; the synchronous SQLite read also stalls other IPC during boot.

**Scope**
- Stop awaiting the last-conversation restore in `init()`: set the current conversation id immediately (so the panel + skeleton render), then hydrate on the next idle tick (`requestIdleCallback`/post-first-paint).
- With pagination + windowing already landed, the deferred hydrate is a bounded ~50-message read.
- Plays with the WS19-16 boot splash: splash → shell with chat skeletons → content; no layout jump when messages land (skeleton reserves the scroll area, list pins to bottom on first fill).

**Acceptance**
- Harness boot-hydrate mark moves off the critical path; time-to-interactive shell on the jumbo fixture is independent of last-conversation size; no jitter when messages fill in.
