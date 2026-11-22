---
taskId: 01M80Z5VCM6KBAT2JTJWCYHSCH
title: 'A job whose CLI dies mid-turn ends done, not as a failed try'
status: in-review
priority: medium
labels:
  - bug
  - familiar
  - squad
workstream: WS37
workstreamId: WS37-17
order: 8
created: '2026-11-22T06:30:27.472Z'
updated: '2026-11-22T06:40:44.483Z'
---
Found while verifying WS37-11 in the headless harness (2026-11-22).

## What happens
A squad job whose `claude` CLI is killed mid-turn (`kill -9` while it waits on a Bash `sleep 120`) ends `done`. It isn't counted as a failed try, so it never goes stuck (U17) and no stuck ask lands in Needs you. If the reply has no PR, the card moves to In Review as "finished, no PR", as if the work were done.

## Repro
1. Familiar on `claude:haiku`, `familiar.squad.maxTries: 1`.
2. Start a card job whose card says "run `sleep 120` with the Bash tool, then reply DONE".
3. Once it's running, `kill -9` the `claude --input-format stream-json …` process (the parent of the `sleep 120` shell).
4. Within a pump, the job's state is `done` with no wait reason. Expected: a failed try, which with maxTries 1 means `stuck` with a stuck ask.

## Likely cause (unconfirmed)
`dispatchReport` (`src/main/kleron-tools/hub.ts`) decides from the chat's messages once the space stops reporting the chat as running. `dispatchOutcome` finds the partial assistant reply written before the tool call ("I'll run sleep 120…") and returns `done`. `SquadHost.pollRunning` (`src/main/familiar/squad/SquadHost.ts`) trusts that. A turn that ended on a process exit or error, rather than a result, needs to read as `failed`. Check what the chat records when the CLI dies (an error part, a turn-ended-without-result marker), and make `dispatchOutcome` honour it. It may also affect Hub dispatch cards, which share this report.

## Done when
- Killing a running job's CLI counts as a failed attempt: retried while tries are left, stuck with a stuck ask after.
- A unit test covers a chat whose last turn ended on a dead process.
