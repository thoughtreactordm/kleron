---
taskId: 01M3BDW2S9GTSD2G5SVE8XB3R0
title: >-
  chat: show queued delegate jobs as queued Delegate rows, not untracked
  subagents
status: backlog
priority: medium
labels:
  - chat-ui
workstream: WS21
workstreamId: WS21-20
order: 103
created: '2026-09-25T04:41:11.195Z'
updated: '2026-09-25T04:41:11.195Z'
---
**A `kleron_delegate` job waiting for a concurrency slot renders as "Subagent · Not tracked", which looks exactly like a native Gemini `invoke_subagent` call.**

Seen on 2026-09-25: five delegate jobs were dispatched in one message. `DelegateJobService` runs at most 4 per conversation (`DelegateJobService.ts:134`, FIFO queue; covered by `DelegateJobService.test.ts:81`), so the fifth (dlg-23) sat `queued`. The four running jobs showed as "Delegate (antigravity:…) · Running" rows. The queued one showed as a generic Subagent card built from the tool call, with "Not tracked in this session (e.g. after a reload)". It was a real delegate the whole time (`kleron_delegate_status` reported `queued`).

This undercuts WS21's goal of making it obvious whether work went through the governed delegate engine or an ungoverned native subagent.

## Cause (to confirm)

The Delegate row is created from the job's start event, which only fires when the job leaves the queue. Until then the tool-use part has no matching background task, so the chat falls back to the generic "not tracked" subagent card.

## Work

- Emit or record the delegate task when the job is **queued**, with a `queued` state, so the row exists from dispatch.
- Render it as "Delegate (model) · Queued", ideally with its place in line ("waiting for a slot, 4 running").
- Keep "Not tracked" only for genuinely unknown tasks (e.g. after a reload).
- Check the waiting bar and the subagent drawer (WS21-17) count queued jobs correctly.

## Test

- **Unit:** dispatching 5 jobs yields 5 Delegate rows, 4 running and 1 queued. The queued row turns running when a slot frees.
- **Live:** dispatch five delegates in one message and confirm no "Subagent · Not tracked" card appears.
