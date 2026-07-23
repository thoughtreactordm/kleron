---
taskId: 01KXXP8X1KTXE73MXE07VYP5R1
title: LM-05 · Ouro IPC handlers + preload bridge
status: in-progress
priority: high
labels:
  - ipc
  - main
workstream: WS13
workstreamId: WS13-7
dependsOn:
  - 01KXXP82YB28FZW8G9W0TY6E9J
  - 01KXXP88B06SWH0G6J4XCD1R9F
effort: medium
order: 6
created: '2026-07-19T17:20:08.754Z'
updated: '2026-07-23T22:38:01.361Z'
---
**Phase 1 — Persistence (main↔renderer bridge).**

**Intent:** Expose graph CRUD, run control, and a run-event stream to the renderer.

**Touch:** new `src/main/ipc/loopHandlers.ts` (register alongside existing handlers) + `src/preload/index.ts` & `index.d.ts` bridge. Channels: graph CRUD (→ LM-03), run control start/pause/resume/stop/kill (→ LM-04), and a `loop:run-event` push channel for live status.

**Reuse:** follow an existing handler module (e.g. `kanbanHandlers.ts`) + its preload typing.

**AC:** renderer can CRUD a graph, start/kill a run, and receive run events over IPC.

⚠ shared-file: serialize vs other cards editing preload/IPC registration.
