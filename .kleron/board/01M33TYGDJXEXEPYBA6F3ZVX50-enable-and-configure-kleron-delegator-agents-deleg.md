---
taskId: 01M33TYGDJXEXEPYBA6F3ZVX50
title: Enable and configure Kleron Delegator (agents.delegator.enabled)
status: in-review
priority: medium
labels:
  - delegator
  - settings
  - mcp
workstream: WS11
workstreamId: WS11-6
order: 4
created: '2026-09-22T05:55:46.731Z'
updated: '2026-09-23T20:14:39.035Z'
---
**Goal:** Enable and verify the Kleron Delegator tool family (`kleron_delegate`, `kleron_delegate_await`, `kleron_delegate_status`) so orchestrating agents like Claude Opus 5 or Gemini can offload bounded subtasks to cheaper delegate models (e.g., `claude:haiku` or `ollama:qwen3:8b`).

### Context
- Currently, `agents.delegator.enabled` defaults to `false` in `src/shared/settings/defaults.ts`.
- When disabled, Kleron's MCP server does not register `kleron_delegate`, `kleron_delegate_await`, or `kleron_delegate_status`, causing agent delegations to fail with "tool does not exist".
- The UI control exists in Settings -> Runtime Adapter -> "Enable Delegator".

### Scope
1. Enable `agents.delegator.enabled: true` in user configuration or evaluate default-on policy.
2. Configure `agents.delegator.defaultDelegate` (e.g. `claude:haiku` or local Ollama model).
3. Test `kleron_delegate` invocation from a Claude Code / Opus 5 session and Antigravity turn.
4. Verify `kleron_delegate_await` collects and reports the summary/result correctly.
