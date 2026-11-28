---
taskId: 01M8FF8Q0RCTEHFZWSERK7VFCP
title: Add an agy codec and hook script to the tool gate
status: in-review
priority: high
labels:
  - antigravity
  - acp
  - permissions
workstream: WS40
workstreamId: WS40-9
order: 5
created: '2026-11-27T21:41:00.565Z'
updated: '2026-11-27T22:05:42.877Z'
---
## Why

The WS40-8 spike (wiki `spike-agy-acp-probe`, section WS40-8) showed that an agy `PreToolUse` hook fires under `agy acp` for every tool, fails closed, and holds a `deny` in every mode. That's enough to gate agy the way Kleron already gates Claude, Codex and Cursor (spec-familiar §14.1, `src/main/services/delegate/shellGate.ts`). This card adds the transport. The Familiar gate and chat edit cards build on it.

## What

- An `agy` wire in `SHELL_HOOK_CODECS` / `TOOL_HOOK_CODECS`:
  - Parse stdin: `toolCall {id, name, args}`, `cwd`, `conversationId` (equal to the ACP `sessionId`). Args are capitalised: `write_file {Path, Content}`, `edit_file {Path, Target, Replacement}`, `run_command {CommandLine}`, and MCP tools named `mcp_<server>_<tool>`.
  - Answer `{"decision": "allow"|"deny"|"ask"|"force_ask", "reason"}`.
- **Never answer `{}`, because it denies.** "No opinion" is `{"decision":"ask"}`. Cover this with a test.
- The hook script forwards stdin to the gate route on the Kleron MCP server, like `shellHookScriptSource()`. It checks a Kleron env var first (hooks inherit agy's env) and answers `ask` when the var is missing, so a stray `hooks.json` can't block the user's own `agy` sessions.
- Write the hook to `<worktree>/.agents/hooks.json` (`"matcher": "*"` on `PreToolUse`) and add `.agents/` to `.git/info/exclude`. Remove it when the run ends.
- Set the handler `timeout` with the 60s MCP tool-call ceiling in mind. A timeout fails closed (`signal: killed`).

## Done when

- The codec maps every probed tool to a `ToolGateCall` and back, with unit tests that include the `{}`-denies case.
- A live `agy acp` run in a worktree shows a hook `deny` blocking `write_file` and `edit_file`, with the reason reaching the model.
- Without the env var, the hook answers `ask` and the session behaves as if no hook were installed.
