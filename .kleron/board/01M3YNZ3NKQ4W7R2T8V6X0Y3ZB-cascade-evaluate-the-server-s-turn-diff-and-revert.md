---
taskId: 01M3YNZ3NKQ4W7R2T8V6X0Y3ZB
title: "cascade: evaluate the server's turn diff and revert RPCs for diff cards and rewind"
status: in-review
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
updated: '2026-10-04T02:30:00.000Z'
---
**The language server can compute a turn's file diffs and roll a conversation's edits back to a step. We build diff cards ourselves, and the rewind card plans its own rollback. For Gemini chats, the server may already do both.**

From the [published schema](https://github.com/jkfujinami/antigravity-grpc-schemas) (`language_server.proto`):

- `GetTurnDiff { conversation_id, step_index }` returns `file_diffs` (per file: additions, deletions, original and modified contents) plus the turn's step range.
- `GetRevertPreview` and `RevertToCascadeStep` preview and undo the workspace edits made after a given step.

## Work

- WS21-24 row E7 checks that these RPCs answer for a Cascade turn that edited files.
- Compare `GetTurnDiff` output with our diff cards for the same turn. If it matches, consider using it for Gemini chats.
- Check whether `RevertToCascadeStep` also rewinds the conversation, or only the files. Report the answer on the "Rewind a conversation and its code to an earlier prompt" card (`01M3M8AX6H8D5JH6G157P52CVX`).

## Answers (live 2026-10-03)

GetTurnDiff `{conversationId, stepIndex}`: any stepIndex inside the turn returns the whole turn (asked at the USER_INPUT and at the last step, identical answers; `turnEndIndexExclusive` 6 for a 6-step turn). `fileDiffs` is a map keyed by file URI with `additions`, `originalContents` (absent for a created file) and `modifiedContents`; `deletions`, `isArtifactFile` and `turnStartIndex` exist in the published proto and appear when non-zero. A turn with no edits returns no `fileDiffs` and sets `turnStartIndex`. A stepIndex past the end is HTTP 400 `invalid_argument: step_index 9999 is out of bounds`.

The contents are not a faithful file image. For a `replace_file_content` that turned `seed` into `edited`, the server's `modifiedContents` was `edited\nseed` (disk: `edited`); for a `write_to_file` creating `hello\n`, it was `hello\n\n` (disk: `hello\n`). Kleron's own `buildEditSnapshotsFromCodeActionStep` matched disk exactly for both, and `originalContents` matched the snapshot's before image. Same result on two runs. So GetTurnDiff cannot feed Kleron's diff cards; it is at most a turn-level index of touched files and line counts.

GetRevertPreview `{cascadeId, stepIndex}`: accurate. `codeEditPreviews[]` of `{fileUri, diff.lines[{text, type}], actionType}`, with `CODE_REVERT_ACTION_TYPE_MODIFY` for the restore and `CODE_REVERT_ACTION_TYPE_DELETE` for the created file.

RevertToCascadeStep: the request (published `language_server.proto`, `RevertToCascadeStepRequest`) is `{cascadeId, stepIndex, metadata, experimentConfig, overrideConfig: CascadeConfig}`. Bare `{cascadeId, stepIndex}` fails HTTP 500 `plan model not specified; you must specify a valid model`, and the failed attempt appends a `CORTEX_STEP_TYPE_ERROR_MESSAGE` step to the trajectory. `{conversationId, …}` fails `run state not found`. With `overrideConfig.plannerConfig.requestedModel.model` set to the model enum (the same shape SendUserCascadeMessage uses) it succeeds: response `{metadata: {revertedUris: [two file URIs]}}`, the created file was deleted and the modified file restored to its original content, AND the trajectory was cut from 16 steps to 1 (only step 0, the first USER_INPUT, remained). The cascade then took a normal turn (thinking, text "ok", complete) and the trajectory grew from that cut point. So the server rewinds files and conversation together, to the given step. Run inside a scratch workspace only.

## Recommendation

Diff cards: keep Kleron's snapshots; do not adopt GetTurnDiff. Rewind: for Gemini chats the server can do both halves of the rewind card, preview with GetRevertPreview and apply with RevertToCascadeStep (with the planner model in overrideConfig); Kleron still truncates its own stored messages and must re-point its trajectory cursor to the cut. Recorded on the rewind card. Follow-up work belongs to the rewind card, not to a new card.

## Probe

`__live__/schemaRpcs.live.ts`, case E7b, `npm run probe:cascade`; results in `docs/plans/cascade-probe-results/schema-rpcs-E7b-*.json`.

## Experience modes

Consider using this in Lite rather than gating it out. Lite's flow is to review the agent's changes, then Apply them, and a server-computed diff per turn could feed that review. Any revert or rewind control follows the rewind card's own gating.
