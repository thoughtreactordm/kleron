---
taskId: 01M3WWZH48XK71DZ9FKZ9JH311
title: >-
  Live ACP contract probe: V3 engine fixtures, enforcement + auth decisions,
  fake ACP agent harness
status: in-progress
priority: high
labels:
  - kiro
  - acp
  - spike
  - human-in-the-loop
workstream: WS28
workstreamId: WS28-1
effort: high
order: 3
created: '2026-10-01T23:32:18.181Z'
updated: '2026-10-01T23:45:42.507Z'
---
**Goal:** Replace the spec's assumptions with captured behavior from the installed Kiro CLI, lock the decisions every runtime card depends on, and leave behind fixtures plus a fake ACP agent so later cards can be tested without a live account. Spec: [[kiro-cli-acp-integration]] § KIRO-0.

**Needs a human with a signed-in Kiro account.** This is the only WS28 card that does.

### Already established (pre-probe, 2026-10-01, `kiro-cli 2.27.0`, KAS 0.66.22)
- **Launch:** `kiro-cli acp --agent-engine=v3 --auth-method=cli`. The default engine is still **v2**; V3 is an opt-in early release. The V2 launch flags `--agent`, `--model` and `--effort` are rejected under V3; initial values go in `_meta.kiro` on `session/new`.
- **`initialize` advertises:**
  - `protocolVersion: 1`
  - `loadSession: true`
  - `promptCapabilities.image`, `promptCapabilities.embeddedContext`
  - `mcpCapabilities.http`, `mcpCapabilities.sse` — HTTP MCP is accepted, so no stdio bridge is needed
  - `sessionCapabilities` list, close, delete, fork
  - `_meta.kiro.replayMarking: true`, `checkpoints`, `policyNotifications`
  - `extensionMethods[]`: `_kiro/memory/*`, `_kiro/workflow/*`, `_kiro/session/*` and others
  - `authMethods`: `aws-builder-id`, `aws-iam-identity-center`
- **`session/new`** (Google-login account, no prompt) succeeded. It returned `sessionId`, `modes` and `configOptions`:
  - `mode`: vibe, spec, quick-spec, bug-fix, **plan**, autonomous, semantic_reviewer
  - `model`: auto, claude-sonnet-4.5, claude-sonnet-4, claude-haiku-4.5, deepseek-3.2, minimax-m2.5, minimax-m2.1, glm-5, qwen3-coder-next
  - `memoryReflection`, **`autopilot` (default on)**, `contentCollection` (default enabled)
  - No `effortLevel` option was advertised with model `auto`.
- **Traffic Kiro sends to the client:**
  - an agent→client request `_kiro/terminal/shell_type`, cancelled via `$/cancel_request` when unanswered
  - notifications: `_kiro/governance/state`, `_kiro/mcp/status`, `_kiro/powers/items_changed`, `_kiro/steering/documents_changed`, `_kiro/progressive_context/items_changed`, `_kiro/tools/didChange`, `_kiro/sessions/changed`
  - `session/update` kinds: `available_commands_update`, `config_option_update`, `session_info_update`
- **stderr reports** `Auth: --auth=acp-callback (host-mediated refresh via _kiro/auth/getAccessToken)` even with `--auth-method=cli`. It also reports `acp.remote_sessions.enabled {"endpoint":"https://app.kiro.dev"}`.
- Throwaway sessions from the pre-probe live in cwd `/tmp/kiro-probe`. Delete them via `session/delete` or `session/list`.

### Scope: capture and decide
1. **Auth:**
   - Run a real `session/prompt` and record whether Kiro calls `_kiro/auth/getAccessToken` on the client, and when (first prompt, token refresh).
   - If it does, decide between two paths: (a) keep `--auth-method=cli` and prove the CLI's own store refreshes in-process, or (b) Kleron implements the callback by reading the token through a supported CLI surface. Never read Kiro's token files directly.
   - Record the signed-out failure shape.
2. **Enforcement path (the spec's live-contract gate):**
   - Prompt Kiro to read a file, write a file, and run a shell command. Record whether it calls the client's `fs/read_text_file`, `fs/write_text_file` and `terminal/create`, or runs the tools itself and only reports them.
   - Record what `autopilot: off` does to `session/request_permission` frequency.
   - **Lock one path:** client-vended execution with the Kleron command gate, or Kiro-native execution with `autopilot` off and every shell/write permission routed through Kleron's command policy before it is presented. Write this into the spec.
3. **Permissions:** capture `session/request_permission` payloads (option kinds and ids, `_meta.kiro.consent`) for shell, write, and MCP tools.
4. **Replay:** run `session/load` on a session with 2+ turns. Capture the replayed updates and how `replayMarking` marks them, and confirm that suppressing until the load response resolves loses nothing live.
5. **Config:**
   - Apply model and mode via `_meta.kiro` on `session/new` and via `session/set_config_option`.
   - Find where `effortLevel` appears (per model?).
   - Record the invalid-model error shape.
6. **Streaming:** capture `agent_message_chunk`, `agent_thought_chunk`, `tool_call` / `tool_call_update` with diff and terminal content, `plan`, `session_info_update` (title, and `kind: "turn_end"`), usage/metering `_meta`, and an image prompt.
7. **MCP:** pass an HTTP `mcpServers` entry on new **and** load, and confirm the tools appear both times. Record whether Kiro also loads the user's global MCP servers and powers per process.
8. **Isolation and lifecycle:**
   - two concurrent processes in different cwds
   - `session/cancel` mid-tool
   - SIGKILL of the child mid-turn
   - cold-start time and RSS per process
9. **Privacy defaults:** document `contentCollection` and remote sessions (`app.kiro.dev`): whether session content leaves the machine by default, and whether Kleron should surface either setting. Decide; don't change user config.
10. **Minimum version:** decide the minimum `kiro-cli` / KAS version and how to detect V2 vs V3 at `initialize` (`agentInfo`, the `_meta.kiro` shape), so an old install fails with an actionable error.

### Deliverables
- Sanitized NDJSON fixtures under `src/main/adapters/kiro/__fixtures__/`, one file per scenario. Strip tokens, emails, OAuth URLs and absolute home paths.
- A **fake ACP agent** test harness built on the SDK's agent-side connection, which replays fixtures and scripts permission and crash scenarios. Keep it electron-free ([[vitest-no-electron-stub]]).
- A "Probe findings" section appended to [[kiro-cli-acp-integration]] that records decisions 1, 2, 5, 9 and 10.

### Lifecycle / sign-off
Push → in-review. Needs human review of the locked decisions before WS28-2 and WS28-4 start. (WS28-3 is brand-agnostic and doesn't wait on this card.)
