---
taskId: 01M3YNZ3NKQ4W7R2T8V6X0Y3ZB
title: "cascade: evaluate the server's turn diff and revert RPCs for diff cards and rewind"
status: backlog
priority: low
labels:
  - antigravity
  - cascade
  - spike
workstream: WS21
workstreamId: WS21-36
dependsOn:
  - 01M3YNZ3N7AJPSV7GPH9Z3NRJV
effort: low
order: 145
created: '2026-10-02T16:08:13.232Z'
updated: '2026-10-02T18:05:00.000Z'
---
**The language server can compute a turn's file diffs and roll a conversation's edits back to a step. We build diff cards ourselves, and the rewind card plans its own rollback. For Gemini chats, the server may already do both.**

From the [published schema](https://github.com/jkfujinami/antigravity-grpc-schemas) (`language_server.proto`):

- `GetTurnDiff { conversation_id, step_index }` returns `file_diffs` (per file: additions, deletions, original and modified contents) plus the turn's step range.
- `GetRevertPreview` and `RevertToCascadeStep` preview and undo the workspace edits made after a given step.

## Work

- WS21-24 row E7 checks that these RPCs answer for a Cascade turn that edited files.
- Compare `GetTurnDiff` output with our diff cards for the same turn. If it matches, consider using it for Gemini chats.
- Check whether `RevertToCascadeStep` also rewinds the conversation, or only the files. Report the answer on the "Rewind a conversation and its code to an earlier prompt" card (`01M3M8AX6H8D5JH6G157P52CVX`).

## Outcome

A note in `PROTOCOL.md` and on the rewind card saying whether to use these RPCs.

## Experience modes

Consider using this in Lite rather than gating it out. Lite's flow is to review the agent's changes, then Apply them, and a server-computed diff per turn could feed that review. Any revert or rewind control follows the rewind card's own gating.
