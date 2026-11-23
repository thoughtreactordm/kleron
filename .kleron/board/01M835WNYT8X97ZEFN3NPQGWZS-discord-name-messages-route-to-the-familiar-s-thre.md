---
taskId: 01M835WNYT8X97ZEFN3NPQGWZS
title: >-
  Discord @name messages route to the Familiar's thread and mirror the reply
  back
status: todo
priority: medium
labels:
  - familiar
  - squad
  - p2
  - discord
  - connectors
workstream: WS37
workstreamId: WS37-24
dependsOn:
  - 01M835W5Z7SSNW10AQ8KY6DJT2
effort: medium
order: 107
created: '2026-11-23T03:06:15.896Z'
updated: '2026-11-23T03:06:15.896Z'
---
[[spec-familiar-squad]] §7, §8 (R20, R25, U30, U33).

## Do
- **Inbound:** `@vivi …` or `!vivi …` in the paired channel routes to Vivi's ongoing Hub thread, through the same intercept the Hub uses (WS37-8).
  - An unknown name gets one short reply listing the switched-on Familiars.
- **Mirror (U33):** the Familiar's reply to a message that came from Discord also posts to Discord as a webhook message under its identity. Thread messages sent from the Hub stay in the Hub.
  - Track the origin per turn. If you send the next message from the Hub, that turn doesn't mirror.
- Long replies split at Discord's length limit on paragraph boundaries.

## Done when
- Messaging `@cid what's stuck?` from Discord gets Cid's answer in Discord, and the exchange also shows in Cid's Hub thread.
