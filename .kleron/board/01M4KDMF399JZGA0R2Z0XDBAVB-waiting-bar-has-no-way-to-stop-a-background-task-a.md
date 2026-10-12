---
taskId: 01M4KDMF399JZGA0R2Z0XDBAVB
title: >-
  Waiting bar has no way to stop a background task (and the row goes stale after
  a model switch)
status: triage
priority: high
labels:
  - chat
  - waiting-bar
  - background-tasks
  - found-in-ws21-qa
  - alpha14
workstream: WS21
triageKind: suggestion
order: 1
created: '2026-10-10T17:26:38.952Z'
updated: '2026-10-10T17:26:38.952Z'
---
**Found in:** WS21 phase 3 QA, build 0.26.0-alpha14. Tester's requirement: "at bare minimum, we need a way to stop background tasks from the waiting bar."

**Problem**
In `src/renderer/src/components/chat/ChatWaitingBar.vue` the only stop control is a single Stop button, rendered only when the turn is parked (`v-if="parked"`, lines 45-53). A bar that reads "N background task(s) running" (the non-parked wording, line 163) has no stop control at all, and the composer's Stop has nothing to stop when no turn is streaming. Even when parked, Stop ends the wait and every command behind it; the per-task rows (lines 59-111) are static or open the subagent drawer, and none can be stopped individually.

**What the tester saw (conversation `ee1f3f8f`)**
- A Claude Haiku chat started `ping -n 40 127.0.0.1` in the background. The bar read "1 background task running / Ping localhost 40 times" with no Stop.
- The tester switched the same chat to Gemini 3.1 Pro (High). Kleron interrupted the Claude session at 17:23:54.7Z, fell back to SIGINT after 4 s, and the CLI exited at 17:23:58.8Z, about 22 s before the ping would have finished on its own. The tester reports the ping was cancelled by the switch; the process queries in the screenshot carry no times, so a natural finish at ~17:24:21Z is not ruled out.
- After the switch the Gemini chat still listed "1 background task running / Ping localhost 40 times": a stale row for a task owned by the exited Claude session.

**Suggested fix**
- A stop control on each task row, in both the running and parked states.
- A bar-level stop that is not gated on `parked`.
- Clear, or mark as ended, any task row whose owning session has exited.

**Open question**
Whether a model switch should end a Claude session's background commands at all, or warn first. For Antigravity sessions a switch preserves commands by default (`antigravity.endCommandsOnClose` off); the Claude path has no equivalent setting.

Evidence and log excerpt: `docs/plans/ws21-phase3/testing.md`, "Side finding ... no way to stop a background task from the waiting bar".
