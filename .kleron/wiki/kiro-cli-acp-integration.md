---
title: Kiro CLI ACP Integration
created: '2026-10-01T00:00:00.000Z'
updated: '2026-10-01T00:00:00.000Z'
---
# Kiro CLI ACP Integration

> **Status:** accepted 2026-10-01 and cut into workstream **WS28** (see "Review addendum"
> below). **Recommendation:** go, with the live ACP contract probe (WS28-1) as the
> implementation gate. This replaces the uncompleted archived ACP spike
> `01KV8HMQYR5PVH3RG8NT5GHCFK`, which predates Kiro exposing an ACP server.
>
> **Primary scope:** Kiro as a first-class Kleron chat agent. A Kiro delegate runner is a
> separate follow-on and is not required to ship primary-chat support.

## Decision summary

Kleron should integrate Kiro through **Agent Client Protocol (ACP)** by spawning
`kiro-cli acp` and acting as the ACP client.

Do not build the primary integration around terminal scraping or repeated
`kiro-cli chat --no-interactive` calls. Kiro's ACP server already exposes the lifecycle
Kleron needs: initialization, new/loadable sessions, prompt streaming, cancellation,
tool-call updates, permissions, images, modes, models, effort, and client-supplied MCP
servers. Headless `stream-json` remains useful for a later bounded delegate runner.

The runtime belongs behind the existing `AgentSessionService`. It is a new brand session
implementation, not a second chat pipeline:

```text
Chat composer
  -> existing claudeStream:* IPC aliases
  -> AgentSessionService
  -> KiroAcpSession
  -> kiro-cli acp (JSON-RPC over stdio)
  -> ACP session/update
  -> normalized StreamEvent[]
  -> existing chat cards, waiting state, journal, persistence, AgentsPanel
```

Use the official `@agentclientprotocol/sdk` stable ACP v1 client rather than maintaining a
home-grown JSON-RPC implementation. Kiro-specific extensions stay inside the Kiro adapter;
the generic SDK transport must not leak Kiro semantics into the rest of the app.

## Goals

- Show Kiro in the existing agent selector when `kiro-cli` is installed.
- Run new and resumed multi-turn Kiro conversations through the existing stream-session
  path.
- Normalize Kiro text, tool calls, tool results, file diffs, errors, usage, and completion
  into existing `StreamEvent` contracts.
- Reuse the current permission cards and `claudeStream:respondToPermission` IPC path.
- Attach the conversation-scoped Kleron MCP server without permanently changing the
  user's Kiro configuration.
- Discover models, modes, and effort values from the installed CLI/account instead of
  shipping a hard-coded subset.
- Preserve Kleron's command policy, cwd confinement, worktree behavior, cancellation,
  diagnostics, and actionable error handling.
- Support multiple simultaneous Kiro conversations without cross-routing events,
  permissions, terminal processes, or MCP tools.

## Non-goals

- Reimplementing Kiro's agent loop, tools, specs, hooks, skills, powers, or compaction.
- Importing or editing the user's Kiro configuration as part of normal startup.
- Mirroring every Kiro slash command in the first release.
- Treating Kiro account quota as available unless the live protocol advertises a reliable
  account-level usage source. Turn/context metering and provider quota are separate.
- Making Kiro a delegate target in the primary-chat workstream.
- Building a generic UI for every optional or future Kiro extension before one is needed.
- Supporting ACP v2 while it remains experimental. Negotiate stable ACP v1 and ignore
  unknown extensions safely.

## Why ACP, not headless JSONL

| Requirement | ACP | `chat --no-interactive --output-format stream-json` |
|---|---|---|
| Streaming response and tool activity | Yes | Yes |
| Multi-turn process | Yes | No; respawn/resume per turn |
| Mid-turn permission response | Yes | No; permissions must be granted ahead of time |
| Cancellation | `session/cancel` | Kill the process |
| Session discovery/load | Protocol methods | CLI flags and session IDs |
| Images | Advertised prompt capability | Not the primary documented headless contract |
| Models/modes/effort | Advertised configuration | Launch flags/settings |
| Ephemeral MCP per conversation | `mcpServers` on new/load | Configuration/launch behavior |
| Client-vended terminal/filesystem | Standard ACP client methods | No |

Headless JSONL is still the correct shape for a future `kiro:*` delegate runner because a
delegate is deliberately a bounded, non-interactive job.

## Existing Kleron seams to reuse

| Concern | Existing seam | Kiro integration |
|---|---|---|
| Brand routing | `src/main/services/AgentSessionService.ts` | Add `kiroAcpSession` to `implFor()` and `stopAll()` |
| Descriptor | `src/shared/adapters/types.ts` and registry | Add `KIRO_ADAPTER`; parser is `none` |
| Direct events | `src/main/adapters/antigravity/session.ts` | Follow the direct `StreamEvent` pattern; do not add a stdout parser |
| Stable chat identity | `stream:<conversationId>` | Keep the same terminal/agent ID convention |
| Active-turn recovery | `TurnJournal` | All emitted events continue through `parser:event` |
| Runtime detection | `src/main/services/CapabilityService.ts` | Add `cli.kiro` probing `kiro-cli --version` |
| Executable lookup | `src/main/platform/executable.ts` and environment helpers | Use the existing cross-platform spawn path |
| MCP bridge | `KleronMcpService` | Issue once per conversation; pass in `session/new` and every `session/load` |
| MCP interactions | `KleronMcpInteractionBroker` | Existing Kleron question/plan/task tools remain unchanged |
| Native permissions | Existing permission event/card/response path | Add ACP request correlation and response routing |
| Shell policy | `src/main/services/delegate/commandPolicy.ts` and shell-gate conventions | Enforce before any client-vended `terminal/create` |
| Agent catalog | `useAgentConfig` plus main-side discovery patterns | Populate Kiro dynamically; no static model array |

## Adapter contract

The descriptor should express the transport Kleron actually provides:

```ts
export const KIRO_ADAPTER: KleronAgentAdapter = {
  brand: 'kiro',
  capabilityId: 'cli.kiro',
  parser: 'none',
  capabilities: {
    nativeInteractionTools: false,
    mcp: 'streamable-http',
    planFlow: 'native',
    multiTurn: 'stream-session',
    permissionModes: ['default', 'auto', 'plan'],
    taskSource: 'mcp',
    usesMarkerFallback: false
  },
  // ACP session creation carries mcpServers; there are no spawn-time MCP args.
  mcpInjection: NO_MCP_INJECTION,
  // ACP client terminal requests are executed in-process by Kleron when supported.
  shellGate: IN_PROCESS_SHELL_GATE
}
```

The exact permission-mode and plan-mode exposure is capability-driven. If the installed
Kiro build does not advertise a compatible plan mode, Kleron hides that choice rather than
simulating it or hard-coding a mode ID.

## Runtime shape

### Process ownership

`KiroAcpSession` is a singleton service with one entry per Kleron conversation. Each entry
owns its own `kiro-cli acp` child process and one Kiro session ID.

This intentionally favors isolation over process pooling:

- a crashed or wedged ACP server affects one chat;
- stdout request IDs and permission requests cannot cross conversations;
- cwd, worktree, MCP endpoint, and lifecycle match Kleron's current per-conversation
  session model;
- stopping a chat has an unambiguous process to cancel and reap.

Do not introduce a shared ACP daemon or a second global session registry. If process cost
proves material later, pooling can be evaluated behind the same `KiroAcpSession` surface.

Suggested adapter tree:

```text
src/main/adapters/kiro/
  session.ts       # AgentSessionImpl lifecycle and per-conversation entries
  events.ts        # ACP update -> StreamEvent normalization
  clientTools.ts   # fs/* and terminal/* ACP client handlers
  permissions.ts   # ACP request correlation and response encoding
  catalog.ts       # installed-account model/mode/effort discovery
  types.ts         # narrow Kiro extension envelopes only where SDK types stop
```

The official ACP SDK owns NDJSON framing, request IDs, validation, and standard protocol
types. `types.ts` must not copy the standard ACP schema.

### Start and resume

`start(opts)` performs this sequence:

1. Resolve cwd with `resolveAgentCwd()` and spawn `kiro-cli acp` through the shared
   executable/environment helpers.
2. Register every agent-to-client handler before initialization or session creation.
3. Call `initialize` with Kleron's supported client capabilities.
4. Read the returned capabilities and optional Kiro extension advertisement. The running
   server is authoritative.
5. Issue the conversation-scoped Kleron MCP endpoint when MCP is enabled.
6. If `resumeSessionId` exists, call `session/load`; otherwise call `session/new`.
7. Send cwd, additional workspace directories when supported, and the Kleron MCP server on
   both new and load. Kiro does not persist client-supplied MCP declarations.
8. Apply only model/mode/effort values the live session advertises.
9. Store the returned Kiro session ID in the existing brand-keyed session ID map through
   the normal `agent:started` event path.

Kleron must not read or mutate Kiro session files directly. Resume is a protocol operation.

### Send, cancel, stop, and crash

- `sendUser` calls `session/prompt` with text and supported image blocks.
- Only one prompt may be active per Kiro session; reject a racing send explicitly.
- `interrupt` responds `cancelled` to pending permission requests, then calls
  `session/cancel` and waits for the active prompt to settle.
- The prompt response settles a V3 turn. Do not wait for a V2-only `TurnEnd` discriminator.
- `stop` cancels the turn, releases client terminals, revokes MCP, closes the ACP
  connection, and reaps the child process.
- Unexpected process exit emits one actionable `agent:error`, completes the stale turn,
  and marks the entry dead. It must not silently fall back to Claude or one-shot chat.
- Restart recovery creates a new ACP process and uses `session/load` with the persisted
  Kiro session ID. Replayed updates must not duplicate already persisted chat parts.

## ACP-to-StreamEvent normalization

Kiro's protocol events should be normalized at the adapter edge. No renderer branch should
switch on `brand === 'kiro'` merely to render ordinary text, tools, diffs, or errors.

| ACP signal | Kleron event/result |
|---|---|
| prompt begins | `turn:start` |
| agent message chunk | `agent:reasoning` with streamed text |
| tool call, pending/in progress | `agent:tool-use`; preserve `toolCallId` as `callId` |
| tool call content/result | `agent:tool-result` |
| diff content | `agent:file-edit` with workspace-relative path and old/new text |
| execute tool / embedded terminal | `agent:shell-cmd`, linked by `callId` |
| failed tool call | `agent:tool-result` with `isError: true` |
| context-usage extension | `agent:usage` with `usageSource: 'kiro'` |
| turn-completion metering | per-turn usage fields when present |
| prompt response settles | `turn:end` |
| protocol/process failure | `agent:error`, then settle the turn exactly once |

Tool updates are patches, not replacements. Maintain a per-entry map keyed by
`toolCallId`, merge later fields, and emit stable call IDs. Unknown update kinds and unknown
`_meta` siblings are ignored with diagnostic logging, not fatal errors.

ACP paths are absolute on the wire. Convert display/file-card paths to workspace-relative
paths and reject client filesystem operations outside the allowed workspace roots.

## Client-vended filesystem and terminal operations

ACP allows the agent to ask the client to read/write files and create/manage terminals.
This is the preferred control point because Kleron can enforce confinement and command
policy before an operation executes.

Kleron should advertise only capabilities it fully implements:

- `fs/read_text_file`: resolve against the session's allowed workspace roots; allow reads
  only inside those roots.
- `fs/write_text_file`: apply the same confinement, perform the write in main, and allow
  Kiro's diff/tool notifications to drive the existing review UI.
- `terminal/create`: validate absolute cwd against allowed roots, reconstruct a safely
  displayable command from the argv array, run Kleron's command policy, then spawn through
  a small terminal registry owned by the session entry.
- `terminal/output`, `terminal/wait_for_exit`, `terminal/kill`, `terminal/release`: operate
  only on terminals owned by that Kiro session; cap retained output and always reap.

**Live-contract gate:** Kiro must be proven to use the advertised client methods for its
file and shell tools. ACP permits agents to execute their own tools and merely report them.
If Kiro bypasses `terminal/create` or `fs/write_text_file`, Kleron's client handlers are not
an enforcement boundary. In that case the first implementation must either establish an
agent-scoped `ask` policy that forces ACP permission requests for every shell/write action,
or declare Kiro native execution governed by Kiro's own policy rather than falsely claiming
Kleron command-gate parity. This decision is locked by the contract-probe card before the
runtime cards begin.

## Permissions and security

Kiro V3 sends `session/request_permission` as an agent-to-client request with an
authoritative list of options. Kleron must:

1. Correlate the JSON-RPC request ID, session ID, and tool call ID.
2. Normalize it into the existing `agent:permission-request` card.
3. Show only choices Kiro supplied; never synthesize an always-allow option.
4. Run Kleron's command policy before presenting or auto-answering a shell request. A
   Kleron denial cannot be overridden in the UI.
5. Return the exact selected `optionId`.
6. Support one-time allow/deny first. Persistent consent metadata is deferred until its
   scope and storage UX are designed deliberately.
7. Respond with `cancelled` when the turn or session stops.
8. Refuse a second blocking permission for the same conversation using the existing
   admission-control behavior rather than stacking cards.

Security invariants:

- Never log access tokens, OAuth URLs, authorization headers, full environment maps, or
  sensitive permission metadata.
- Treat MCP annotations and Kiro extension `_meta` as untrusted display hints.
- Never open an OAuth URL without a visible user action.
- Unknown agent-to-client requests receive a JSON-RPC method error; they must not hang.
- Kiro/user `deny` decisions remain denials. Kleron must not attempt to weaken them.
- Session IDs are opaque and scoped by brand in Kleron's persistence.
- No normal integration path writes `~/.kiro` or project `.kiro` configuration.

## Kleron MCP attachment

When `agents.mcp.enabled` is on:

1. Issue the existing conversation-scoped streamable-HTTP endpoint.
2. Convert it to the ACP `mcpServers` declaration accepted by the live Kiro version.
3. Send it in both `session/new` and `session/load`.
4. Keep the endpoint scoped to the Kleron conversation and stable for that session entry.
5. Revoke it on stop/crash just like every other adapter.

Do not merge the endpoint into `.kiro/settings/mcp.json`, a custom agent profile, or global
Kiro configuration. Kiro's MCP status/OAuth extensions are optional UI enhancements; basic
Kleron tool availability must not depend on implementing them.

Kiro has native permission prompts but not Kleron's app-specific question, plan-card, and
kanban semantics. Keep `nativeInteractionTools: false` so the current Kleron MCP parity and
domain tools are registered. Those tools continue to synthesize the same existing events.

## Models, modes, effort, agents, and images

The picker must not ship a partial static Kiro model list.

- Discover the installed account's models through a documented machine-readable CLI or
  ACP surface during capability/catalog refresh.
- Treat the live session's advertised configuration options as authoritative before
  applying a selected model or effort.
- Reconcile stale persisted selections: retain the Kiro brand, select the advertised
  default, and notify the user that the prior model is unavailable.
- Build effort choices from the advertised `effortLevel` values. Do not reuse Claude's
  effort list or assume every Kiro model accepts every level.
- Discover session modes and map plan mode only when a planner mode is advertised. Keep
  Kiro custom-agent/mode IDs opaque.
- Advertise image input in Kleron's `AgentConfig` only when ACP initialization reports
  image prompt capability, and encode existing `AgentImageBlock`s as ACP content blocks.
- Catalog discovery failure disables or degrades only the Kiro choice and reports an
  actionable remedy; it does not block app startup.

The first release may present one Kiro brand group with a dynamically generated entry per
model plus the advertised default. Exposing every custom Kiro agent as a separate Kleron
brand is unnecessary; advertised Kiro modes/configurations remain within the Kiro session.

## Authentication and setup UX

Kleron does not own Kiro credentials. The adapter uses the installed CLI's supported local
authentication flow.

- Missing executable: disabled selector entries with the normal capability hint.
- Installed but signed out: fail session start with an actionable error naming the Kiro
  login/diagnostic command; do not open a browser automatically.
- ACP-advertised authentication: support only methods confirmed by the live probe and keep
  token material inside main-process memory.
- API-key-only headless authentication is irrelevant to the primary ACP path.

## Diagnostics

Use structured logs under a stable `KiroAcpSession` tag:

- process spawn/exit and CLI version;
- negotiated ACP version and capability names, never secrets;
- session new/load, prompt start/settle/cancel;
- event/update kind counts;
- permission requested/resolved/cancelled;
- MCP attach/status without tokenized URLs;
- client terminal creation/exit/release with redacted command metadata;
- unknown extensions and protocol validation failures.

Persistent failures surface once through the existing user-facing error path with a remedy.
Transient catalog/status checks use the project's transient-error strategy.

## Review addendum (2026-10-01)

A review against the code and a pre-probe of `kiro-cli 2.27.0` (KAS 0.66.22) changed or
added the following. The WS28 cards carry the detail; WS28-1 is the source for every
decision still marked open.

- **Engine:** the ACP server defaults to the **v2** engine. Launch with
  `kiro-cli acp --agent-engine=v3 --auth-method=cli`. V3 rejects the `--agent`, `--model`
  and `--effort` flags; send initial values as `_meta.kiro` on `session/new`. WS28-1 sets
  the minimum version and how V2 is detected.
- **Confirmed by `initialize`:** `loadSession`, image prompts, `mcpCapabilities.http`
  (so the Kleron MCP endpoint attaches directly with no stdio bridge), and
  `_meta.kiro.replayMarking`. Replay suppression drops updates while `session/load` is
  pending or when they carry the replay marker.
- **Catalog source:** models and modes arrive only as `configOptions` on `session/new`, so
  discovery uses a throwaway session (WS28-9). The advertised `mode` values include `plan`.
  No `effortLevel` was advertised for model `auto`.
- **`autopilot` config option, default on:** Kleron's permission modes map onto it (WS28-7).
- **Permission contract:** the existing contract only fits Claude (`allow | deny`, no
  option list). WS28-3 extends it additively and owns the shared types and the renderer
  card.
- **Open, decided in WS28-1:**
  - Auth: stderr reports `acp-callback` via `_kiro/auth/getAccessToken`.
  - Shell/write enforcement path.
  - Privacy defaults: `contentCollection` and remote sessions at `app.kiro.dev`.
- **Added scope:**
  - `agent_thought_chunk` → `agent:thinking`.
  - Title from `session_info_update`.
  - `config_option_update` reflected in the composer.
  - Stall watchdog `kiro.turnTimeoutMs` and idle reap `kiro.idleTimeoutMinutes`.
  - Allowed-roots rule for WS19 multi-root workspaces.
  - Settings UI, palette and tier declarations per AGENTS.md.
  - Process-cost measurement.

| Design label | Card | Notes |
|---|---|---|
| KIRO-0 | WS28-1 | Probe, fixtures, fake ACP agent. Needs a human with a Kiro account |
| KIRO-1 | WS28-2 | Owns every WS28 settings key |
| (new) | WS28-3 | Option-list permission contract. Brand-agnostic, can start immediately |
| KIRO-2 | WS28-4 | Transport and lifecycle |
| KIRO-3 | WS28-5 | Event normalization |
| KIRO-4 | WS28-6 | Client fs/terminal handlers. Owns the shared execution-policy helper |
| KIRO-5 | WS28-7 | Permission bridge and `autopilot` mapping |
| KIRO-6 | WS28-8 | MCP attachment |
| KIRO-7 | WS28-9 | Dynamic catalog. Only card that edits `useAgentConfig` |
| KIRO-8 | WS28-10 | Hardening and signoff |
| KIRO-9 | WS28-11 | Optional delegate runner (backlog) |

## Card cuts

The identifiers below are design labels; the real card ids are in the mapping table in the
review addendum above. Dependencies are explicit so the work can be serialized
where central files overlap.

### KIRO-0 — Live ACP contract probe

**Purpose:** replace assumptions with captured behavior from the currently supported Kiro
CLI.

**Scope:**

- Install/authenticate Kiro in a disposable development profile without changing project
  config.
- Record the exact ACP launch argv and negotiated stable protocol version.
- Capture sanitized fixtures for initialize, new, load, prompt, cancel, message streaming,
  tool calls, diffs, model/mode/effort options, images, usage, and permissions.
- Prove whether Kiro uses client-vended `fs/*` and `terminal/*` when advertised.
- Prove ephemeral HTTP MCP on both new and load.
- Verify two simultaneous ACP processes/sessions do not cross-route state.
- Record auth failure, invalid model, MCP failure, cancellation, and child-process crash
  behavior.
- Decide the shell/write enforcement path described above.

**Acceptance:** a checked-in sanitized fixture set plus a short findings section appended
to this design. Every subsequent card can test against fixtures without requiring a live
account.

### KIRO-1 — Brand, capability, and adapter foundation

**Depends on:** KIRO-0.

**Scope:** add `kiro` to shared brand/usage types, brand labels/icons, capability IDs and
metadata, capability detection, adapter registry, and `KIRO_ADAPTER`. Update exhaustive
tests and fixtures. No live chat yet.

**Acceptance:** installed/uninstalled detection is correct on supported platforms; Kiro is
represented without falling through to Claude; all exhaustive maps compile and test.

### KIRO-2 — ACP SDK transport and session lifecycle

**Depends on:** KIRO-1.

**Scope:** add the official ACP SDK, implement `KiroAcpSession` process ownership,
initialize/new/load/prompt/cancel/stop, resume ID capture, idle lifecycle, crash handling,
and `AgentSessionService` routing. Emit only minimal start/end/error events initially.

**Acceptance:** a fixture agent can run two isolated multi-turn conversations, resume one,
cancel one, crash one, and shut down without leaked children or unresolved requests.

### KIRO-3 — ACP event normalization

**Depends on:** KIRO-2.

**Scope:** translate message chunks, tool-call patches, results, diffs, terminals, usage,
completion, and failures into existing `StreamEvent`s. Add replay dedupe and active-turn
journal coverage.

**Acceptance:** fixture streams render through existing text/tool/diff/shell/usage paths;
call IDs remain stable; every turn settles exactly once; unknown updates do not crash.

### KIRO-4 — Client filesystem, terminal registry, and command gate

**Depends on:** KIRO-2 and the KIRO-0 enforcement decision.

**Scope:** implement only the ACP client methods proven live: confined file reads/writes and
session-owned terminal create/output/wait/kill/release. Apply command policy before spawn,
bound output memory, and clean all processes on cancel/stop/crash.

**Acceptance:** traversal/out-of-root cwd is rejected; denied commands never spawn;
compound/argv behavior matches the command-policy decision; terminals cannot be accessed
across sessions; all child processes are reaped.

### KIRO-5 — Native ACP permission bridge

**Depends on:** KIRO-2; coordinate with KIRO-4 because both enforce execution policy.

**Scope:** map `session/request_permission` into existing permission cards, route responses
back through the current IPC facade, support cancel/admission control, and enforce supplied
option lists. Persistent consent is excluded.

**Acceptance:** allow-once, reject-once, policy denial, cancellation, duplicate blocking
requests, and stale responses all behave deterministically; no request hangs.

### KIRO-6 — Ephemeral Kleron MCP attachment

**Depends on:** KIRO-2.

**Scope:** issue/revoke the existing MCP endpoint, encode it in ACP new/load requests, and
verify Kleron question, plan, task, kanban, preview, and delegate tools follow the existing
capability/settings gates.

**Acceptance:** no Kiro config file changes; resumed sessions regain tools; concurrent
chats bind only to their own conversation; revocation clears pending interactions.

### KIRO-7 — Dynamic catalog, modes, effort, and images

**Depends on:** KIRO-2. Can proceed beside KIRO-3/4/5/6 after the session contract is
stable.

**Scope:** main-side Kiro discovery, renderer catalog integration, validation against live
session options, plan-mode mapping, effort choices, image content, unavailable-selection
fallback, and actionable catalog/auth errors. Reuse existing selector components.

**Acceptance:** all currently advertised model/effort choices appear without a hard-coded
model list; stale choices recover visibly; plan appears only when advertised; image support
matches negotiation.

### KIRO-8 — Integration hardening and signoff

**Depends on:** KIRO-3 through KIRO-7.

**Scope:** cross-platform spawn behavior, multi-chat isolation, restart/load/replay,
worktree cwd, MCP failure, auth failure, process crash, diagnostics redaction, capability
refresh, and regression coverage for existing brands.

**Acceptance:** the verification matrix below passes, followed by full lint, typecheck, and
test suite. Existing Claude, Codex, Cursor, Antigravity, and HTTP-agentic behavior remains
unchanged.

### KIRO-9 — Optional Kiro delegate runner

**Depends on:** primary integration only for shared brand/catalog types; it is not on the
primary-chat critical path.

**Scope:** add a `kiro:<model>` bounded runner using documented headless `stream-json`, the
existing delegate command policy/tool catalog, timeout/abort conventions, and delegate
result normalization.

**Acceptance:** Kiro can be explicitly selected and routed as a delegate, honors cwd and
command policy, reports result/usage/error consistently, and cannot recursively delegate.

## Dependency and overlap plan

```text
KIRO-0
  -> KIRO-1
      -> KIRO-2
          -> KIRO-3 --\
          -> KIRO-4 ---\
          -> KIRO-5 ----> KIRO-8
          -> KIRO-6 ---/
          -> KIRO-7 --/

KIRO-1/7 -> KIRO-9 (optional follow-on)
```

- Serialize KIRO-1 and KIRO-2 because they both touch shared brand/session routing.
- KIRO-4 and KIRO-5 share the execution-policy boundary; either serialize them or agree on
  their interface before parallel work.
- KIRO-3, KIRO-6, and KIRO-7 are otherwise separable after KIRO-2.
- Only KIRO-7 should own `useAgentConfig`/selector catalog changes.
- Only KIRO-6 should own MCP declaration encoding and bridge lifecycle.
- Run full lint and typecheck after merging parallel cards, per repository policy.

## Verification matrix

### Availability and setup

- CLI absent, installed, signed out, and authenticated.
- Capability refresh after installing or removing the CLI.
- macOS/Linux executable plus Windows shim resolution.
- Unsupported or old ACP version produces an actionable error.

### Conversation lifecycle

- New chat, three-turn context retention, cancel, retry, stop, idle expiry.
- App reload and `session/load` without duplicated replayed messages.
- Two concurrent Kiro chats in different worktrees.
- Model switch and effort switch using advertised values.
- Invalid/stale persisted model recovery.
- Text plus image prompt when advertised.

### Rich event parity

- Streaming prose.
- File read/edit tool card and diff card.
- Shell command, live output, success, failure, and truncation.
- Concurrent/updated tool calls preserve call identity.
- Usage/context update when reported.
- Unknown extension/update is ignored and diagnosed.

### Permission and policy

- Allow once, deny once, cancel, and stale response.
- Kleron command-policy denial cannot be overridden.
- Kiro persistent options are not invented or silently selected.
- User/Kiro deny remains denied.
- Out-of-root file access and terminal cwd are rejected.
- No cross-session terminal or permission response access.

### MCP

- Kleron MCP disabled and enabled.
- Ask-user, propose-plan, task, kanban, preview, and delegate exposure gates.
- MCP startup failure and session resume.
- No writes to user/workspace Kiro config.
- Revocation on normal stop and process crash.

### Regression

- Claude native permissions and stream input.
- Codex/Cursor resume-exec sessions.
- Antigravity direct events.
- HTTP-agentic sessions.
- Existing chat persistence, waiting bar, TurnJournal, and AgentsPanel behavior.

## Source references

- [Kiro ACP documentation](https://kiro.dev/docs/cli/acp/)
- [Kiro ACP V3 migration guide](https://kiro.dev/docs/cli/v3/acp-migration/)
- [Kiro headless mode](https://kiro.dev/docs/cli/headless/)
- [Kiro permissions](https://kiro.dev/docs/permissions/)
- [Kiro MCP documentation](https://kiro.dev/docs/mcp/)
- [ACP protocol overview](https://agentclientprotocol.com/protocol/v1/overview)
- [ACP terminal methods](https://agentclientprotocol.com/protocol/v1/terminals)
- [ACP filesystem methods](https://agentclientprotocol.com/protocol/v1/file-system)
- [ACP tool calls and permissions](https://agentclientprotocol.com/protocol/v1/tool-calls)
- [Official ACP TypeScript SDK](https://github.com/agentclientprotocol/typescript-sdk)

