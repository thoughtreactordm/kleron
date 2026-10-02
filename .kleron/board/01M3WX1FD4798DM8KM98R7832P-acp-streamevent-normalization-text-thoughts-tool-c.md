---
taskId: 01M3WX1FD4798DM8KM98R7832P
title: >-
  ACP → StreamEvent normalization: text, thoughts, tool-call patches, diffs,
  shell, usage, title, config updates
status: in-review
priority: high
labels:
  - kiro
  - acp
  - agents
  - chat
workstream: WS28
workstreamId: WS28-5
dependsOn:
  - 01M3WX130JPF24032S4EJ1QPCP
effort: high
order: 31
created: '2026-10-01T23:33:21.952Z'
updated: '2026-10-02T00:59:51.395Z'
---
**Goal:** Kiro turns render through the existing chat paths (prose, thinking, tool cards, diff cards, shell cards, usage HUD) with **no `brand === 'kiro'` branch in the renderer**. Spec: [[kiro-cli-acp-integration]] § ACP-to-StreamEvent normalization, KIRO-3.

### Scope
`src/main/adapters/kiro/events.ts` is a pure function from `session/update` (plus the entry's tool map) to `StreamEvent[]`. Mapping:

| ACP | Kleron |
|---|---|
| `agent_message_chunk` | `agent:reasoning` (house pattern, same as Antigravity: this *is* the visible text, don't "fix" it to thinking) |
| `agent_thought_chunk` | `agent:thinking` |
| `tool_call` / `tool_call_update` | `agent:tool-use` then `agent:tool-result`; `toolCallId` → stable `callId`; failed → `isError: true` |
| diff content | `agent:file-edit`, workspace-relative path, old/new text |
| execute kind / terminal content | `agent:shell-cmd` linked by `callId` |
| `plan` | the existing task events (`agent:task-*`), **or** ignored. Decide with the reviewer, given `taskSource: 'mcp'`, and record the choice in the spec |
| `session_info_update` with title | the existing conversation-title path, respecting `titleManuallySet` |
| `config_option_update` (model/mode changed by Kiro) | an event the composer can reflect, via the existing selection channel. Coordinate the payload with WS28-9 |
| `current_mode_update` | same channel as above |
| usage / metering `_meta` (shape per WS28-1) | `agent:usage` with `usageSource: 'kiro'`; context % only when reported |
| `available_commands_update`, unknown kinds, unknown `_meta` | ignored, debug-logged with counts, never fatal |

- **Tool updates are patches:** keep a per-entry map keyed by `toolCallId`, merge fields, and emit stable call ids. Clear the map at turn end.
- **Paths:** ACP paths are absolute; convert display/card paths to workspace-relative ones. Never emit `file://` URIs (AGENTS.md § File References).
- All events go through `parser:event`, so TurnJournal active-turn recovery works unchanged.

### Tests
Fixture-driven (WS28-1 fixtures):
- prose + thinking
- a concurrent tool-call patch sequence keeps identity
- edit with diff
- shell success, failure and truncated output
- usage
- title update
- an unknown update kind is ignored
- every fixture turn settles exactly once

### Verify
- Live: ask Kiro to read a file, edit it, and run `ls`. The tool, diff and shell cards render like other brands (screenshots).
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
Push → in-review. Needs human GUI verification.
