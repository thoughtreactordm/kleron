---
taskId: 01M7GVAHDS4B16EC9GXANP0AAZ
title: Hub dispatch and result tools
status: in-review
priority: high
labels:
  - p3
workstream: WS35
workstreamId: WS35-24
dependsOn:
  - 01M7GVA39QG2Z7FQ7NSGEG8J74
order: 26
created: '2026-11-16T00:15:15.895Z'
updated: '2026-11-16T01:30:27.958Z'
---
P3-c in [[spec-hub]] (H33, H34, H35). Modelled on `kleron_familiar_handoff` / `_result` (`RunEngine.chatHandoff`).

**Scope**
- Main path to create a conversation in a named space. Today's `createConversation` always uses the current scope.
  - If the space isn't live, make it live in the background with no switch, like the lazy relaunch (WS35-18 / H26).
  - Mark the conversation as started from the Hub (a new origin field: source Hub conversation id, so the result can find its way back).
- `kleron_space_dispatch({ space, prompt, agent?, model?, worktree? })`:
  - uses the space's default agent unless the call names a brand and model;
  - runs without a worktree unless asked;
  - **returns at once** with the chat id (MCP calls die at 60s);
  - needs no approval of its own (H34). The chat runs under the space's permission mode, and its prompts reach the inbox.
- `kleron_space_result({ chatId })` returns status (running, needs you, done or failed) and the final reply.
- Both are gated by `gateHub`. Serialize with WS35 `kleron_spaces_list` (same tool registry files).

**Done when** a Hub chat dispatches into a hidden or inactive space, the work runs there, and the result tool reports it.
