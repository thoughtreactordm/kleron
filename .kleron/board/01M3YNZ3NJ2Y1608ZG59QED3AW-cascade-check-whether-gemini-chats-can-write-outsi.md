---
taskId: 01M3YNZ3NJ2Y1608ZG59QED3AW
title: 'cascade: check whether Gemini chats can write outside the workspace'
status: backlog
priority: medium
labels:
  - antigravity
  - cascade
  - safety
  - spike
workstream: WS21
workstreamId: WS21-35
dependsOn:
  - 01M3AXP0W0YRYSBTRRK5P4WRM1
effort: medium
order: 144
created: '2026-10-02T16:08:13.232Z'
updated: '2026-10-02T18:05:00.000Z'
---
**In a Gemini chat, file writes are never gated, and nobody has tested what happens when the model writes outside the workspace. Delegates catch this with `writeGuard.ts`. Chat sessions have no equivalent.**

From `PROTOCOL.md`: "**File writes do NOT gate.** A `write_to_file` turn … ran to completion with no `WAITING` step at any point, identically to `'auto-allow'`. `'ask'` mode protects shell commands, not file edits, at least for edits inside the tracked workspace (writes outside it — a materially different risk surface — were not tested)."

The [published schema](https://github.com/jkfujinami/antigravity-grpc-schemas) has a `FilePermissionInteraction` arm (`allow`, `scope`, `absolute_path_uri`) on `CascadeUserInteraction`. That suggests the server may ask before some file accesses, which we've never seen happen.

## Work

- Live probe, added to the WS21-14 harness:
  - In `'ask'` mode, ask the model to write a file outside the tracked workspace: in the user's home folder, and in a sibling folder.
  - Record whether a `WAITING` step appears, which interaction arm it uses, and whether the write happens.
- If writes outside the workspace go through unprompted, decide between two fixes and cut an implementation card:
  - reuse the delegate write guard for chat
  - gate writes client-side the way Kiro's `evaluateKiroExecution` does (see WS21-34)
- If the server does prompt with `file_permission`, map it to our permission card and record it in `PROTOCOL.md`.

## Done when

`PROTOCOL.md` records the live behaviour for writes outside the workspace, and any gap has an implementation card.

## Experience modes

All modes. It's a safety fix. It matters most in Lite, where agents are meant to stay inside their isolated worktree until the user applies the changes.
