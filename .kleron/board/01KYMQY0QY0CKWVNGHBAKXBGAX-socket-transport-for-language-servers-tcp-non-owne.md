---
taskId: 01KYMQY0QY0CKWVNGHBAKXBGAX
title: Socket transport for language servers (TCP) + non-owned lifecycle
status: in-progress
priority: medium
labels:
  - editor
  - main
  - codemirror
  - lsp
workstream: WS15
workstreamId: WS15-16
dependsOn:
  - 01KYMQABVKCCMW3611AJ4NW5M8
effort: medium
order: 0
created: '2026-07-28T16:11:41.181Z'
updated: '2026-08-21T01:55:16.214Z'
---
**Agent:** _tbd_ (effort: medium) · not every language server is a child process — some are already running and you connect to them.

**Goal:** A `LanguageServerConfig` can describe a server reached over TCP instead of spawned over stdio, with a lifecycle that reflects "we do not own this process." Generic capability — no Godot specifics land here (that's WS15-17).

### Scope
- **Transport seam.** `src/main/services/lsp/transport.ts` — `LspTransport { write(buf), onData(cb), onClose(cb), close() }`.
  - `StdioTransport` — a *pure extraction* of the current spawn path (`LanguageServerService.ts:321-371`): stdout→stream, stderr logging, `proc.on('error')` spawn-failure handling, `proc.on('exit')`, and the SIGTERM→SIGKILL dispose ladder (`:462-477`). Behavior must not change.
  - `TcpTransport` — `net.connect`, feeding the identical `MessageStream`. Framing is already transport-agnostic (`jsonRpc.ts` — "no child process and no Electron in sight"), so nothing in the decoder changes.
- `LanguageServerConfig.transport?: { kind: 'stdio' } | { kind: 'tcp', host?: string, port: number }`, defaulting to `stdio` so all three existing configs are untouched. Serializable, so WS15-13's `lsp.json` can express it.
- **Lifecycle divergence — the actual substance of this card:**
  - `initialize.processId` must be `null` for a server we did not spawn. The LSP spec defines it as the pid of the process that *started* the server; sending our own pid for an external server is a lie that some servers act on. Currently hardcoded to `process.pid` (`:377`).
  - **Disposal must not kill the remote.** The stdio path sends shutdown and then kills the child; the TCP path closes the socket and must *not* send `exit` — that would terminate a server the user shares with other clients.
  - **Reconnect ≠ restart.** `restartDelay()` (`jsonRpc.ts:189`) backs off exponentially to 30s and `MAX_RESTARTS` gives up — correct for a crashing binary, wrong for a socket whose peer simply is not up yet. TCP configs get a patient fixed-interval reconnect with no attempt cap.
  - **New status state.** "Not installed" (`unavailableReason`) does not describe a closed port. Add a `waiting` / `disconnected` state to `LspServerStatus` that the renderer can render as neutral-informational rather than an error. Connection refused must not log-spam — it is the expected steady state when the peer is offline.
- Keep `transport.ts` node-only so it unit-tests without an electron stub ([[vitest-no-electron-stub]]).
- Extend `src/main/services/lsp/__fixtures__/stubLanguageServer.cjs` with a `--tcp <port>` mode so both transports test against the same fixture.

### Verify
- Unit: `TcpTransport` round-trips framed messages against the stub in TCP mode; `processId: null` asserted for tcp configs and `process.pid` for stdio.
- **Regression:** TypeScript, Vue and Rust intelligence unchanged end to end — the stdio extraction is the risky half of this card, not the new transport.
- Stop the stub mid-session → status becomes `waiting`, no error toast, no log flood; restart it → reconnects and open documents resync.
- Dispose a TCP session → the stub process is still alive afterwards.
- Reconnect interval stays fixed (does not back off to 30s) across a long peer outage.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS15-11 (config shape and registry rebuild land once, not twice). Parallel to WS15-12/13. Serialize against other cards touching `LanguageServerService.ts`. Branch `ws15/lsp-tcp-transport`. Push → in-review. Context: [[spec-codemirror-editor]].
