---
taskId: 01M808DMZ817F71SP8W8MYR3B0
title: 'Hand-backs: kleron_squad_ask and the merge, post, spend and delete detectors'
status: in-review
priority: high
labels:
  - familiar
  - squad
  - p1
  - guardrails
workstream: WS37
workstreamId: WS37-4
dependsOn:
  - 01M808D7KKKS2MZSVYCGGMFRN5
effort: high
order: 3
created: '2026-11-21T23:52:45.797Z'
updated: '2026-11-22T02:21:05.763Z'
---
[[spec-familiar-squad]] §6.2 (R13, R14, U18).

Four things wait for you. A job never stalls on them: the agent hands them back and carries on.

## Do
- Detect these in the per-run shell hook and the MCP gate, using `policy/git.ts` and `policy/shell.ts`, and refuse them with a hand-back message:
  - **Merge:** `gh pr merge`, or merging into a branch outside the Familiar's prefix. Covered by In Review, so no ask is made.
  - **Post as you:** `gh pr/issue comment`, `gh issue create`, connector sends, email.
  - **Delete:** `git push --delete`, card and doc deletes, `rm` outside the worktree.
  - **Spend:** past the allowance.
- A `kleron_squad_ask` tool, available to squad jobs only. Its kinds are `post` (target and draft), `delete` (what), `spend` (why, roughly how much) and `stuck` (note). It records a `SquadAsk`, and the job keeps going.
- Acting on an ask is a host action you trigger with a click:
  - **Send** posts the draft.
  - **Delete** deletes.
  - **Allow once** lets that one job spend.

  Each job that would spend raises its own ask (U18).
- When the allowance runs out, jobs wait; each raises its spend ask once.

## Done when
- A job that tries `gh pr comment` gets a hand-back message, files a `post` ask with its draft, and finishes its other work.
- Clicking Send (from a test seam) posts the comment.
- Tests cover the detectors against the shell and git parsers.
