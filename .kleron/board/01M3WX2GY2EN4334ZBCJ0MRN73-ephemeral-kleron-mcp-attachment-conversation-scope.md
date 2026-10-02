---
taskId: 01M3WX2GY2EN4334ZBCJ0MRN73
title: >-
  Ephemeral Kleron MCP attachment: conversation-scoped HTTP endpoint in
  mcpServers on every new/load, revoke on stop/crash
status: in-review
priority: medium
labels:
  - kiro
  - acp
  - mcp
workstream: WS28
workstreamId: WS28-8
dependsOn:
  - 01M3WX130JPF24032S4EJ1QPCP
effort: medium
order: 1
created: '2026-10-01T23:33:56.287Z'
updated: '2026-10-02T02:10:54.957Z'
---
**Goal:** Kiro chats get Kleron's MCP tools (ask/plan/task/kanban/wiki/preview/delegate) under the same gates as every other brand, without touching Kiro's configuration. Spec: [[kiro-cli-acp-integration]] § Kleron MCP attachment, KIRO-6.

### Scope
- When `agents.mcp.enabled` is on:
  - Call `KleronMcpService.issueSession()` once per conversation entry.
  - Encode the result as an ACP HTTP `mcpServers` entry. WS28-1 confirmed `mcpCapabilities.http: true`, so no stdio bridge is needed.
  - Pass it in **both** `session/new` and every `session/load`, because Kiro does not persist client-supplied servers.
  - Keep the endpoint stable for the entry. Revoke it via `revokeByConversation` on stop, crash and idle reap.
- Never write `~/.kiro` or project `.kiro` MCP config, custom agent profiles or global settings.
- Kiro's `_kiro/mcp/status` notification: log Kleron's server status (no tokenized URLs). If the Kleron server fails to initialize, raise one `agent:warning` with a remedy, not a fatal error.
- `_kiro/openExternalUrl` (MCP OAuth): never open a URL without a visible user action. Out of scope beyond replying with a method error, unless WS28-1 shows it's needed.
- `nativeInteractionTools: false` stays, so the Kleron parity and domain tools register. Confirm that the mode gates (WS24-4), preview-control gates and delegator gates apply to Kiro sessions the same way they do for other brands. Also confirm the mode-aware steer reaches Kiro, either through Kiro's instruction surface or via the MCP server instructions, and document which.
- Concurrency: two Kiro chats must each bind only to their own conversation's endpoint.

### Tests
- `mcpServers` present on new **and** load (fake ACP agent asserts the params)
- MCP disabled → no entry
- revoke on stop and on crash clears pending interactions
- two concurrent entries get distinct endpoints

### Verify
- Live: in a Kiro chat, ask it to list kanban cards and to propose a plan; the existing plan card appears. Resume after an app reload and the tools are still there. `git status` shows no `.kiro` changes.
- `npm run lint && npm run typecheck` + vitest green.

### Parallelization
Owns the MCP declaration encoding and bridge lifecycle for WS28.

### Lifecycle / sign-off
Push → in-review. Needs human verification.
