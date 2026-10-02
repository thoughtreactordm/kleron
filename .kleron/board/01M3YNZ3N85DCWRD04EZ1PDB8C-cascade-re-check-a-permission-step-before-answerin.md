---
taskId: 01M3YNZ3N85DCWRD04EZ1PDB8C
title: 'cascade: re-check a permission step before answering it'
status: in-review
priority: high
labels:
  - antigravity
  - cascade
  - permissions
workstream: WS21
workstreamId: WS21-25
effort: medium
order: 134
created: '2026-10-02T16:08:13.232Z'
updated: '2026-10-02T17:40:00.000Z'
---
**We answer a permission prompt using the step index from our last poll, and never check that the step is still waiting. If the user takes a while, the answer can land on a step the server has already moved past.**

omnigent ([design doc](https://github.com/omnigent-ai/omnigent/blob/main/docs/antigravity-native-rpc-core-design.md)) found that a `WAITING` step times out after a period of inactivity. The step goes to `CORTEX_STEP_STATUS_ERROR`, and Antigravity retries with a fresh `WAITING` step at a higher `stepIndex`. Answering the old index returns HTTP 500 `input not registered for step N`. The same error is also returned for a malformed payload. Kleron has no handling for that error today.

avenor ([`interaction.go`](https://github.com/sdougbrown/avenor/blob/main/internal/runtime/agy/interaction.go), `Answer()`) does the check first. It re-reads the step with `GetCascadeTrajectorySteps` and confirms three things:

- the step is still `CORTEX_STEP_STATUS_WAITING`
- the `requested_interaction` is unchanged
- `step_generation_version` matches the one it saw

If any of them fails, it drops the answer as stale and sends nothing. Otherwise it sends `HandleCascadeUserInteraction` exactly once, under a lock.

## Work

- Before calling `HandleCascadeUserInteraction` in `AntigravityCascadeClient`, re-read the step and apply avenor's three checks.
- If the step has timed out and a newer `WAITING` step asks the same thing, answer the newer step. If the request differs, close the old card as "Expired" and show the new one.
- Map `input not registered for step N` to an expired-prompt outcome, not a turn error.
- Send each answer at most once, even if the user clicks twice.

WS21-24 row E3 measures the timeout and the retry behaviour. Row E6 confirms whether `step_generation_version` is populated. If it isn't, fall back to comparing the step index and status.

## Test

- Unit: an answer for a step that has moved to `ERROR`, with a newer `WAITING` step for the same request, goes to the newer step.
- Unit: an answer for a step whose interaction changed is not sent, and the card is marked expired.
- Unit: a double click sends one RPC.
- Live: leave a `run_command` permission card open past the server timeout, then approve it. The command runs once and the turn continues.

## Related

WS21-19 (stale cards after a reload) covers the renderer side of the same problem.

## Live result (WS21-24, 2026-10-02)

The probe did not reproduce omnigent's retry. With a 20-second prompt timeout the step went to `ERROR` and the model moved on without asking again. Answering the old step returned `input not registered for step N`. `stepGenerationVersion` isn't set on waiting steps, so the guard ignores it. Kleron chats send the broker's wait time plus 30 seconds as the timeout, so a timed-out prompt is rare. The re-check now treats a step that moved on as stale and leaves it to the next poll, instead of ending the turn.

## As built (code review, 2026-10-02)

The old card isn't relabelled "Expired". The decision is already shown on it, and changing a resolved card's state needs renderer work. Instead the chat gets a notice: "Antigravity moved on before your answer reached it, so that answer wasn't applied. If it still needs one, it will ask again." If it does ask again, that's a new card. Relabelling the old card can be a follow-up if the notice isn't enough.
