---
taskId: 01M35QKCNZHX4WWABX5MYK5JAE
title: Verify the waiting-bar spinner settles once ghost background tasks are gone
status: triage
priority: medium
labels:
  - chat-ui
  - antigravity
  - verify
triageKind: human-verify
workstream: WS21
workstreamId: WS21-12
dependsOn:
  - 01M35QHTJT496MYH0JHQ3GZ53N
effort: low
order: 0
created: '2026-09-22T23:35:45.589Z'
updated: '2026-09-23T15:10:16.902Z'
---
No code change expected. This is a UI confirmation after the launch-gating card lands.

**Reported symptom:** after the agent has fully replied, the "waiting on N background tasks" blade keeps spinning, implying work is still running.

**Assessment:** the blade is not broken. It is being fed ghost tasks by the ungated launch detection — `view_file` reading a doc that mentions a task banner registers a fake task that never completes. Fix the ghosts and the blade has nothing stale to display.

## ⚠️ Do NOT "clear backgroundWaitTasks on turn:end"

The original write-up prescribed this. **It would break a shipped feature.** Park-and-resume (`2d5a959b feat(chat): surface parked turns waiting on background tasks`) deliberately keeps the bar up across `turn:end` while the stream session is alive — that is the entire point: showing the user the turn is parked on real background work, not finished.

On current `main`, `backgroundWaitTasks` is already cleared in exactly the two correct places:

- `chat.ts` ~1499 — when the next turn opens its bubble
- `chat.ts` ~1923 — when the session ends

Both are covered by the four tests in `src/renderer/src/stores/__tests__/chat.waitingBar.test.ts`. Clearing on `turn:end` would make the bar vanish at precisely the moment it is most needed, and would fail those tests.

Also note the earlier diagnosis referenced `sessionTerminal === true` in `chat.ts` — that identifier does not exist in the file.

## What to check

1. Run a turn where the agent reads a file mentioning background tasks (`PROTOCOL.md` is ideal) → no phantom `view_file` or `npm run` entries in the blade.
2. Run a turn that launches a genuine background command → blade shows it, and clears when the task reports done.
3. Let a turn park on real background work → blade stays up with the parked wording. **This is correct behaviour, not a bug.**
