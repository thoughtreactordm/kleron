---
taskId: 01M38AYF42EAG7KMKP39WJ0HCN
title: >-
  Shared MCP-bridge helper for CLI sessions + one broker decision helper; clear
  naming vestiges
status: in-review
priority: low
labels:
  - mcp
  - refactor
  - adapters
  - codex
  - cursor
triageKind: suggestion
workstream: WS16
workstreamId: WS16-17
order: 0
created: '2026-09-23T23:52:20.352Z'
updated: '2026-09-27T05:47:58.869Z'
---
**Duplication:**
- The Codex and Cursor sessions are near-copies: slog, makeTerminalId, buildEnv, MCP issue/revoke, idle timer, stop, in-flight guard. Extract a shared per-turn CLI session base or helper.
- `requestDecision` is duplicated between HttpAgenticSession and KleronMcpService. They differ only in ack/detach and a `sessionToken = conversationId` hack. Move it into a single broker-side helper.

**Vestiges** (rename only, with no behaviour change):
- `parser: 'ollama'` shared by 4 brands.
- Codex's brand id is `'openai'`. It's persisted in settings and chat DB, so this needs a migration or should be left alone. Decide first.
- "Nimbalyst"-named types/comments in the Antigravity files.
- The `AgentSessionService` header omits Antigravity.

**Related:** the stop-path cleanup (`revokeByConversation` in every brand's `stop()`) landed on `model-delegate-updates`. The helper should own that, so a new brand can't forget it.

Source: adapter/MCP review pass during the WS23 router test (2026-09-23).
