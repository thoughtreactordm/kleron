---
taskId: 01M835WT0EP922BC3PSTMA86XQ
title: 'ntfy squad pings: one event set, only "needs you" on by default'
status: todo
priority: medium
labels:
  - familiar
  - squad
  - p2
  - notifications
  - settings
workstream: WS37
workstreamId: WS37-25
effort: low
order: 108
created: '2026-11-23T03:06:20.044Z'
updated: '2026-11-23T03:06:20.044Z'
---
[[spec-familiar-squad]] §8, §10.1 (R20, U32). Goes through the WS34 notification layer.

## Do
- **Event set (§10.1):** check what WS37-15 already converted. Squad events map to one set of four: needs you, brief, done and stuck. That set drives ntfy and the Discord channel.
  - Each event is its own setting, wired into the Squad tab with tier metadata.
- **Defaults (U32):** only "needs you" is on. Brief, done and stuck can each be switched on.
- A ping names the Familiar and the space, and opens the matching Hub item.
- Respect the WS34 focus gate: no ping while you're looking at the Hub.

## Done when
- With the defaults, a new squad ask pings ntfy, and a finished job doesn't.
- Switching "done" on makes finished jobs ping.
