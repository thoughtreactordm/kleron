---
taskId: 01M3Z6XSQZ2A2T3T5SGKPSZGCD
title: 'cascade: drain queued composer messages when a parked background turn completes'
status: in-review
priority: high
labels:
  - antigravity
  - cascade
  - chat
  - bug
workstream: WS21
workstreamId: WS21-38
effort: medium
order: 147
created: '2026-10-02T21:05:00.000Z'
updated: '2026-10-10T18:30:00.000Z'
---
**A message queued while a Gemini chat ran a long command looked ignored: the reply that came back was the command's result, not an answer to the message.**

Seen 2026-10-02 on 0.26.0-alpha2: the user queued "once the build is complete, cut a PR and start Phase 3" while Gemini ran a build in the background. When the build finished, the chat showed a build report and nothing else.

## What actually happened

The first version of this card blamed the composer queue. The queue was fine. The server's own trajectory for the cascade (`4cafbf93…`) showed:

| Step | Time (UTC) | What |
|---|---|---|
| 207 | 20:57:47 to 20:59:24.82 | The build, a `run_command` the server sent to the background |
| 208 | 20:58:00 | "I have launched the packaging build…" |
| 209 | 20:59:24.87 | `task_notification`: the build finished |
| 210 | 20:59:24.88 to 33.83 | The server prompts the model on its own to report the result |
| Kleron | 20:59:24.91 | The turn ends 90 ms after step 207 finishes |
| 211 | 20:59:25.15 | The queued message arrives; the server holds it until 210 finishes |
| Kleron | 20:59:33.88 | The new turn takes 210's report as its answer and ends |
| 212 to 253 | 20:59:33 to 21:01:22 | The model pushes the branch and opens the PR, as asked. None of it reaches the chat |

Two bugs:

1. **Background commands were never detected.** `detectBackgroundTaskLaunch` matched a banner that exists only in the model-facing transcript, never on the RPC wire. The D1 probe recorded `capturedTaskId: null` on both 2.17.0 and 2.19.1. So the turn never parked: it sat on the RUNNING step, then ended on the "launched" reply the moment the command finished, before the server's own report.
2. **A turn could end on a step that was not its own.** The new turn's starting cursor landed on 210, and 210's finished reply ended the turn even though the message's `USER_INPUT` (211) already followed it.

## As built

- `AntigravityCascadeProtocol.ts`: `backgroundLaunchOf()` reads the step's `taskDetails` (`{id, title}`, present from the first RUNNING read after a command goes async), falling back to the banner. `taskDetails.id` is `<cascadeId>/task-N`, the sender of the later `task_notification`, so the session's existing park, resolve and resume path now works for `run_command`.
- `consumeLoop`: a terminal step does not end a turn while a `USER_INPUT` already follows it in the snapshot. The earlier step is still shown.
- `AntigravityCascadeClient.ts`: `CascadeStep.taskDetails` typed and documented.
- Tests in `cascadeReplay.test.ts`: the recorded `background-task` fixture yields `background_task_started` named by its task id (poll and stream), and a synthetic replay of the step 210/211 sequence does not end on the queued-ahead answer. Each test fails with its fix removed.
- `__live__/background.live.ts`: D1 records the detected task id (`capturedTaskId`) and the banner match (`bannerTaskId`) separately. Live rerun on 2.19.1: task detected at 4.0s, turn complete at 5.9s; before, the same run blocked until the command ended (28.7s).
- `PROTOCOL.md`: "Background launches on the wire".
- A unit test in `src/renderer/src/stores/__tests__/chat.waitingBar.test.ts` ("a parked turn is not streaming, so the composer queue can drain into it") pins that `turn:waiting` drops the chat store's streaming flag, which is the edge Chat.vue's queue watcher drains on, and that the next `startAgentMessage` raises it again and clears the parked snapshot.

## What a queued message does now

A turn that sends a command to the background now parks: `turn:waiting` closes the bubble, so the chat stops streaming and the composer queue drains straight away. The message goes through the session's restart-while-parked path, which keeps the outstanding task. So:

1. The message reaches Gemini at once, while the command keeps running. Gemini sees "once it finishes, do X" immediately.
2. The new turn ends, then re-parks on the same task.
3. When the command finishes, the server posts the `task_notification` and prompts Gemini, which now has the instruction in context. Kleron resumes into a fresh bubble and shows that work.

Nothing is spliced into the resume: the server already orders the task result and the user's message in its own trajectory.

## Known change: the command's tool card

The tool card for a backgrounded command now settles when the command goes async, with the output captured up to then. The full output arrives in the `task_notification`, which the chat does not render, so the final output reaches the user only through Gemini's report. Before this fix the card waited for the whole output, but the turn blocked for the command's full length and the server's report was lost. This matches how Claude's backgrounded Bash already shows in Kleron. Follow-up: WS21-40.

## Review note (2026-10-03)

An external review of alpha8 claimed the resumed turn never splices the queued message into the prompt, and that the queue watcher cannot fire while parked because the streaming flag stays true. That is wrong. `turn:waiting` calls `completeAgentMessage`, which nulls the streaming terminal, so `isStreamingFor` is false during a park and the watcher's true-to-false edge fires at the moment of parking; the queued message is dispatched then and takes the session's restart-while-parked path. Nothing needs splicing into `resume()`, which by design sends no user message. The only case where a message sits across a park is a paused queue (manual Stop) or auto-send off, and both drain on the resumed leg's `turn:end`, as the user asked for.

## Verified live (QA, 2026-10-09 on 0.26.0-alpha9 and 2026-10-10 on 0.26.0-alpha14)

The whole flow ran in the packaged build against a Kleron-owned server, Gemini 3.8 Flash (High), scratch project `C:\Temp\ws21-qa\project`, runbook `docs/plans/ws21-phase3/testing.md` (local, gitignored):

- **Queue while a background command runs (T1):** `ping -n 40 127.0.0.1` sent to the background, then a follow-up queued while the turn was still open. The follow-up dispatched 240 ms after the park (alpha14), Gemini acknowledged it in its own bubble, and after the ping finished (40 s) it answered it: elapsed time and the newest files, as asked. Pass on both builds.
- **Message sent while parked (T2):** dispatched at once with the ping still running, the waiting bar returned, and the answer came after the ping. Pass on both builds.

Two follow-ups from the same QA went in as triage cards on 2026-10-10: queued messages only send while their chat panel is open, and the waiting bar has no way to stop a background task (its row also goes stale after a model switch).

## Experience modes

All modes. This is core chat reliability.
