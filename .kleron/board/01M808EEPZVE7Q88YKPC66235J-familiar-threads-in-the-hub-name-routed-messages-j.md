---
taskId: 01M808EEPZVE7Q88YKPC66235J
title: 'Familiar threads in the Hub: @name, routed messages, job lines and steering'
status: in-review
priority: high
labels:
  - familiar
  - squad
  - p1
  - hub
workstream: WS37
workstreamId: WS37-8
dependsOn:
  - 01M808D7KKKS2MZSVYCGGMFRN5
effort: high
order: 0
created: '2026-11-21T23:53:12.155Z'
updated: '2026-11-22T05:12:24.322Z'
---
[[spec-familiar-squad]] §7 (R12, R23, R25, U15). Mock: `scripts/mocks/squad` Hub tab.

## Do
- **The thread:** each Familiar gets one ongoing chat in the Hub's chat DB, with `origin: { kind: 'squad', familiar }`.
  - Messages there run as that Familiar, with its playbook as context.
  - Anything that changes code starts a job; it is never done inline.
- **Job lines:** compact lines posted when a job starts, ends, hands back or is stuck. Each links to the job chat and any PR (mock: the job line rows).
- **Addressing in the main Hub chat:**
  - `@name` routes the message to that Familiar's thread.
  - An unaddressed message meant for the squad is routed like a card (Jev).
  - The reply names the Familiar that answered.
- **Steering (U15):** a message in the thread while a job runs steers that job at its next step, the same as typing in the job chat.
- **Compaction (R25):** the thread stays bounded. Older history is compacted past a token budget, and job lines keep their links.
- **"Recent work"** is just the Familiar's job chats with their outcomes. Nothing new is stored for it.

## Done when
- You can talk to Vivi in its thread and `@cid` from the Hub chat.
- Starting a job posts a job line that opens the job chat.
- A steer from the thread reaches the running job.
