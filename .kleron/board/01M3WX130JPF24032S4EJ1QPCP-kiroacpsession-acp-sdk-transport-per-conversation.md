---
taskId: 01M3WX130JPF24032S4EJ1QPCP
title: >-
  KiroAcpSession: ACP SDK transport, per-conversation process lifecycle,
  load/replay suppression, stall watchdog
status: in-review
priority: high
labels:
  - kiro
  - acp
  - agents
  - main-process
workstream: WS28
workstreamId: WS28-4
dependsOn:
  - 01M3WX038F6T07KCF8D2WRXH58
effort: high
order: 30
created: '2026-10-01T23:33:09.262Z'
updated: '2026-10-02T00:43:42.539Z'
---
**Goal:** A working Kiro session behind `AgentSessionService`: start, resume, prompt, cancel, stop, crash and idle-reap. Each Kleron conversation gets its own `kiro-cli acp` process. This card emits only `agent:started`, `turn:start`, `turn:end`, `agent:error` and `agent:complete`; rich events are WS28-5. Spec: [[kiro-cli-acp-integration]] § Runtime shape, KIRO-2.

### Scope
- Add the official `@agentclientprotocol/sdk` (stable v1). It owns framing, request ids and validation. `src/main/adapters/kiro/types.ts` holds only the narrow `_meta.kiro` envelopes and must not copy the standard schema.
- **`src/main/adapters/kiro/session.ts`:** a singleton `AgentSessionImpl` with one entry per conversation (child process, ACP connection, Kiro session id, turn state). Route it in `AgentSessionService.implFor()` and `stopAll()`. Follow the direct-StreamEvent pattern of `src/main/adapters/antigravity/session.ts`.
- **Start:**
  1. Resolve the cwd with `resolveAgentCwd()`.
  2. Spawn using the argv locked by WS28-1 (`kiro-cli acp --agent-engine=v3 --auth-method=cli` at time of writing) via the shared executable/environment helpers.
  3. Drain stderr into the `KiroAcpSession` log tag, with redaction (no tokens, URLs or env).
  4. Register every client handler **before** `initialize`.
  5. Unknown agent→client requests (e.g. `_kiro/terminal/shell_type`) get a JSON-RPC method-not-found error immediately, never silence. If WS28-1 found one Kiro needs answered, implement it.
  6. Known `_kiro/*` notifications are counted and ignored at debug level.
- **Version gate:** reject a V2 engine or a below-minimum version (detection per WS28-1) with an actionable `agent:error` naming the upgrade command.
- **New vs load:**
  - Use `session/load` when `resumeSessionId` exists and `loadSession` is advertised. Otherwise use `session/new`, and if a resume was requested, emit an `agent:warning` that the prior Kiro context couldn't be restored.
  - Send `cwd` and `additionalDirectories` on both. Leave a hook for WS28-8 to supply `mcpServers`.
  - Send initial model/mode via `_meta.kiro` on `session/new` (V3 rejects launch flags). WS28-9 supplies the values.
- **Replay suppression:** updates that arrive while `session/load` is pending, or that carry Kiro's replay marker (shape per WS28-1), are dropped before normalization. They must never reach `parser:event` / TurnJournal, because history is already persisted in chat.db.
- **Turns:**
  - `sendUser` → `session/prompt`. Reject a second concurrent prompt explicitly.
  - The prompt **response** settles the turn: exactly one `turn:end`.
  - `session_info_update` with `kind: "turn_end"` must **not** settle it.
- **Stall watchdog:** `kiro.turnTimeoutMs` with no progress → `session/cancel`, then a settled `turn:end` with an actionable error. Reuse the shape of `cascadeStallWatchdog.ts` where it fits rather than writing a second watchdog.
- **Cancel/stop/crash/idle:**
  - `interrupt` → `session/cancel`, then await settle.
  - `stop` → cancel, close the connection, reap the child, then call a hook for WS28-6 (terminals) and WS28-8 (MCP revoke).
  - Unexpected exit → one actionable `agent:error`, the turn is settled once, and the entry is marked dead. **No fallback to another brand.**
  - Idle processes are reaped after `kiro.idleTimeoutMinutes`; the next send re-spawns and loads.
- Store the Kiro session id through the normal `agent:started` → brand-keyed `sessionIds` path. Never read or write `~/.kiro` session files.
- Keep everything reachable from tests electron-free ([[vitest-no-electron-stub]]).

### Tests
Against the WS28-1 fake ACP agent:
- two isolated multi-turn conversations
- resume with replay suppressed (no duplicate parts)
- cancel mid-turn
- child crash mid-turn
- stall timeout
- an unknown client request gets an error, not a hang
- version-gate rejection
- `stopAll` leaves no live children and no unresolved requests

### Verify
- Live: a new Kiro chat answers three turns with context retained. Reload the app and the resumed chat continues without duplicated messages.
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
Push → in-review. Needs human verification with a live Kiro account.
