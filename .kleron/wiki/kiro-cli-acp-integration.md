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
- Reading Kiro's account quota from its API. ACP advertises no account-level usage
  source, and the API behind it needs Kiro's token. The plan allotment comes from
  kiro-cli's own `/usage` command instead (see "Usage"). Turn/context metering and plan
  quota are separate.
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
| Shell policy | `src/main/adapters/kiro/executionPolicy.ts` (not the delegate `commandPolicy.ts`; see "As built (WS28-6)") | Enforce before any client-vended `terminal/create` |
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

### As built (WS28-5)

`src/main/adapters/kiro/events.ts` does the mapping. Reviewer decisions from 2026-10-01:

- **`plan` updates are ignored** and counted in the turn-end debug log. Kiro's
  `taskSource` is `'mcp'`, so Kleron's checklist comes from the MCP task tools, and a
  second checklist built from ACP plans would compete with it. No WS28-1 capture contains a
  `plan` update; Kiro reports progress through `focus_update` instead.
- **Title and config changes are brand-neutral events.**
  - `session_info_update.title` becomes `agent:title`. The renderer applies it through the
    auto-title rules: a `titleManuallySet` chat is never retitled, and once the agent has
    titled a chat the Ollama auto-title stands down.
  - `config_option_update` and `current_mode_update` become `agent:config` carrying
    `{ model?, mode?, options? }`. The chat store records it per conversation
    (`agentReportedConfigFor`). WS28-9 reflects it into the composer and refreshes the
    catalog cache from it.

Tool naming reuses names the renderer already knows, so cards render without a Kiro branch:

| ACP `kind` | `toolName` | Notes |
|---|---|---|
| `read` / `delete` | `Read` / `Delete` | `file_path` relative |
| `edit` | `Edit` / `Write` | Held until the diff arrives. Whole-file `oldText`/`newText` is trimmed to the changed region (`old_string`/`new_string`). A new file becomes `Write` + `content`. A failed edit is a plain chip, not a diff. |
| `execute` | `Bash` (`agent:shell-cmd`) | Result is `rawOutput.output`. A non-zero `exitCode` sets `isError`. |
| `search` / `fetch` | `Grep` / `WebFetch` | |
| MCP (`_meta.kiro.serverName`) | `mcp__<server>__<tool>` | Arguments are unwrapped from `{ tool_id, arguments }`. |
| other | the ACP `title` | |

Results are capped at 2000 characters, with an `… (output truncated)` marker. At settle,
any tool card Kiro left open gets one error result, and the tool map is cleared.
Transcript updates outside a turn are dropped. Titles, usage and config changes can arrive
between turns.

Usage covers `context_usage` → `agent:usage { contextPercentUsed }` (a new brand-neutral
field the HUD prefers over token math) and `turn_completion` → `turnCount`. Kiro meters
in **credits** (`promptTurnSummaries[].usage`). Each `turn_completion` also emits
`turnCreditsUsed`, a running session `creditsUsed` and `creditUnit`. These are brand-neutral
credit fields, kept apart from `costUsd` because credits are not dollars. Aborted turns
still bill. Replayed completions are dropped with the rest of the replay, so a reload
never double-counts.

The account-level allotment is a `ProviderUsageService` fetcher
(`src/main/services/usage/kiroUsage.ts`). It runs `kiro-cli chat --no-interactive /usage`,
which prints the plan, its reset date and the credits used of the allotment
(`Estimated Usage | resets on 2026-11-01 | KIRO FREE` /
`Credits (4.31 of 50 covered in plan), 8.6%`). The command makes no model call and
bills nothing (verified live). It goes through kiro-cli rather than `GetUsageLimits`, so
Kleron still never holds a Kiro token. Each run leaves an empty session stub under
`~/.kiro/sessions/cli`, so it runs from a dedicated temp cwd and refreshes at most once
per 10 minutes on activity (`activityMinGapMs`). Output it can't parse surfaces as a
snapshot error, never as numbers. The enterprise rolling-30-day format
(`used (N days left)`, `Additional credits:`) is handled from strings found in the
binary only. It stays unverified until a real enterprise sample is captured. `display_error`, `focus_update`, the turn markers and the interaction
kinds are informational and ignored.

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

> **Locked by WS28-1:** Kiro does use the advertised client methods for read, write and
> shell, but runs `delete_file`, `list_directory`, `grep_search` and MCP tools itself. The
> enforcement path is both layers. See "Probe findings" § 2.

### As built (WS28-6)

`src/main/adapters/kiro/executionPolicy.ts` holds the shared helper,
`evaluateKiroExecution(op, roots)`. `clientTools.ts` calls it from every fs/terminal
handler, and WS28-7 calls the same helper on each `session/request_permission`.

- **Allowed roots:** the conversation's resolved cwd (a worktree included), plus every
  other WS19 workspace root that is also sent to Kiro as `additionalDirectories`. Nothing
  else. `kiroAllowedRoots()` builds the set when each link connects, from the same list
  passed to `session/new`/`session/load`, so the roots Kiro is told about and the roots
  Kleron allows can't drift apart. The `additionalDirectories` dep is not wired yet, so
  today the root set is the cwd alone.
- **Paths:** must be absolute. They are resolved first (Kiro sends `/ws/../x` raw), then
  checked on the real path, so a symlink that leaves the root is refused. This is strict
  for reads too: a worktree's junctioned `node_modules` that points outside is not
  readable through the client. Reads cap at 10 MiB. A missing file answers ENOENT
  (`-32603`, the probed shape), which is how Kiro detects a new file before writing it.
  Writes create parent directories.
- **Shell gate: approval-bound, not the delegate allowlist.** The delegate
  `commandPolicy.ts` allowlist admits only verify commands and hard-denies git, rm, `ls`
  and interpreters. No interactive chat brand runs through it, and it would make Kiro chat
  mostly unusable. The user chose (2026-10-01) to bind `terminal/create` to approval
  instead:
  - A command runs only if the user approved **that exact string** in this session's
    `session/request_permission` (`_meta.kiro.command`), and only with a cwd inside the
    roots.
  - `allow_once` permits one run and expires at turn end. `allow_always` permits that
    exact string for the session's lifetime, in memory only.
  - Kiro's own saved permission rules don't count. A command Kiro runs without asking is
    refused with a reason Kiro relays.
  - Approving `ls` never approves `ls && …`.
  - Approvals are recorded in `KiroAcpSession` once the `onPermission` answer resolves
    and before the reply is sent. WS28-7 needs no extra wiring for this.
  - Until WS28-7 lands, every permission is rejected, so no client shell command can run
    yet.
- **Terminal env:** only `KIRO_*` and `AWS_SDK_UA_APP_ID` pass through, because the user
  approves a command, not an env map (`BASH_ENV` or `LD_PRELOAD` would run unseen code).
  Other names are dropped, and only their names are logged.
- **Argv:** a `terminal/create` with non-empty `args` is refused. Kiro sends one shell
  string, run in the advertised `shellType` shell (`bash`, or `powershell` on Windows).
- **Registry:** terminal ids are `term-N` per session entry, and requests naming another
  `sessionId` are refused. Output keeps the last 1 MiB (or Kiro's smaller
  `outputByteLimit`), cut at a character boundary, with a truncation marker on
  `terminal/output`.
- **Reaping:** each command leads its own process group on POSIX and is killed with
  `taskkill /T` on Windows. SIGTERM goes first, then SIGKILL after 2 s.
  - Cancel kills every terminal, which settles the `wait_for_exit` Kiro leaves pending.
  - Turn end, stop, idle reap and crash kill and release all terminals, and also sweep
    jobs the shell backgrounded.
  - `whenIdle()` awaits the reaps.
- **Logs:** commands and refusal reasons are passed through `redactKiroStderr` and
  truncated. Env values are never logged.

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

### As built (WS28-7)

`src/main/adapters/kiro/permissions.ts` (`KiroPermissions`, one per conversation):

- **Policy first.** `kiroPolicyDenial` runs `evaluateKiroExecution` on the tool call's
  standard ACP `kind`, `locations` and `rawInput`, merged from the `tool_call` updates
  before the request (`peekKiroToolCall`). Shell is checked on its command and cwd. Read,
  edit, delete and move are checked on every path they name, and refused if they name
  none. MCP, search and the turn review go to the user. A denial is answered `reject_once`
  at once and shown as a `policyDenied` card with a `kiro-policy:` request id. Replying to
  that card reaches `KiroAcpSession.respondToPermission`, which only logs it.
- **The card** goes through `requestKleronDecision`: the shared broker slot, the card
  emit, and the drop on timeout or cancel. Kiro's options pass through as supplied.
  `toolUseId` is the `toolCallId`, and the name and input are what the tool chip would
  show. A shell card shows `_meta.kiro.command`, the exact string the approval binds to.
  A busy slot is answered `reject_once`. `requestKleronDecision` gained an `AbortSignal`,
  so Kiro cancels only its own card, never a detached Kleron MCP question.
- **The reply** is always a once-option (`kiroPermissionResponse`). An `*_always` choice is
  answered in its once form, and a deny, a reject option or an unknown option all deny.
- **Lifecycle.** Interrupt, turn end, stop and link-down answer pending requests
  `cancelled` and abort their cards. A later decision is logged as `permission-stale`.
- **Modes.** Main maps `default` → `autopilot: off`, `acceptEdits`/`bypassPermissions`
  → `auto` → `autopilot: on`, and `plan` → Kiro `mode: plan` (leaving it restores the
  previous mode). `chat.allowAutoPermission: false` turns Auto into Default in main as
  well as in the renderer. Auto's card-free edits come from the renderer answering
  allow-once after Kleron's policy, because `autopilot` never skips per-tool approval.
  Values are applied with `session/set_config_option` after every new/load and on every
  toggle, and only values Kiro advertised are sent. They are not sent in `_meta.kiro`,
  because KAS's `_meta` schema doesn't parse `autopilot` (finding 5). A turn waits for
  pending config changes under its stall watchdog. A missed Plan shows a warning, and a
  missed `autopilot` is only logged.
- **Shell policy is structural.** It checks the cwd, an empty command and NUL bytes, not
  the command's content (WS28-6). In Auto, the denials a user will actually see are
  out-of-workspace paths and cwds.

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

### As built (WS28-8)

- **One endpoint per process, not per entry.** `KiroSessionDeps.attachMcp` (wired in
  `kiro/session.ts`) issues a `stream-session` binding on each spawn. It is declared as
  `{ type: 'http', name: 'kleron', url, headers: [] }` on that process's `session/new` or
  `session/load`. The process's link releases it by token (`kleronMcpService.revoke`) on
  stop, idle reap, stall recycle, failed connect and crash. Revoking by token, not by
  conversation, means a late exit from a reaped process can't revoke the endpoint of the
  process that replaced it. Kiro doesn't persist client servers, so a new token per process
  costs nothing. Stop also runs `revokeByConversation` (`onSessionEnd`) to clear the
  conversation's tool state, the same as other brands. Idle reap keeps that state (preview
  grants, delegate jobs), because the chat continues.
- **Server name `kleron`.** Kiro titles calls `@kleron/<tool>`, which `events.ts` maps to the
  `mcp__kleron__<tool>` names the chat already renders.
- **Kleron's own MCP calls skip the permission card.** Kiro asks before every MCP call. A
  request whose `consent.capability` is `mcp`, whose `mcpTool.identity.serverName` is the
  server this process was given, and whose title is `@kleron/…` is answered allow-once
  without a card (`isKleronMcpCall`). This is the same choice as Cursor's `--approve-mcps`:
  those tools carry Kleron's own gates. It is the one place `_meta.kiro` decides an allow.
  Other servers' MCP calls still get the card.
- **`server/discover`:** Kleron's stateless SDK server answers it with method-not-found, and
  Kiro connects anyway (checked live on KAS 0.66.22).
- **`_kiro/mcp/status`:** logged as `mcp-status` on each status change, with the tool count
  and the error with any URL redacted. On `failed` (`errorMessage`, e.g. `fetch failed`), one
  `agent:warning` per session names the remedy (stop and resend, or Settings → Agent Bridge).
  `_kiro/openExternalUrl` is left to the SDK's method-not-found.
- **Gates:** tool exposure is `buildServerFor` with `brand: 'kiro'`. That applies the same
  WS24-4 mode, preview-control and delegator gates as every brand. With `planFlow: 'none'`,
  `kleron_propose_plan` is not exposed; plan mode is Kiro's own `mode: plan` (WS28-7/9).
- **Mode steer:** Kiro has no client instruction surface, so the `currentExperienceModeSteer`
  text rides as a leading `<kleron-context>` text block on the prompt. This happens only with
  Kleron's server attached, and only when the steer changed since this Kiro session last saw
  it (reset on `session/new`), as the per-turn CLIs do. Kiro's echo of it
  (`user_message_chunk`) is dropped like every user chunk.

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
- **Decided in WS28-1** (see "Probe findings" below):
  - Auth: keep `--auth-method=cli`; the client never sees `_kiro/auth/getAccessToken`.
  - Shell/write enforcement: client-vended execution plus Kleron policy on every
    permission request.
  - Privacy defaults: surface `contentCollection` read-only; ignore remote sessions.
  - `autopilot` does **not** suppress per-tool approvals (corrects the bullet above).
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

## Probe findings (WS28-1, 2026-10-01)

Captured live from `kiro-cli 2.27.0` (KAS 0.66.22, V3 engine) on a Google-login account,
mostly with `claude-haiku-4.5`. The probe is `scripts/spike-kiro-acp-probe.mjs`; it writes
raw transcripts to `/tmp/kiro-probe/raw/` and sanitizes them into
`src/main/adapters/kiro/__fixtures__/` (one NDJSON file per scenario, with `stderr` and
probe-note lines interleaved). The fake agent in
`src/main/adapters/kiro/__tests__/fakeAcpAgent.ts` replays any fixture through the SDK's
agent-side app and can script a crash or stall at any point. Where a finding comes from
reading the KAS bundle (`~/.local/share/kiro-cli/kas/<ver>/…/acp-server.js`) rather than
the wire, it says so.

### Locked decisions

**1. Auth: keep `--auth-method=cli` (path a).**

- Across 20+ probe sessions launched with the flag, the client never received
  `_kiro/auth/getAccessToken`. The stderr line `--auth=acp-callback` describes KAS's
  internal mode: the `kiro-cli` wrapper sits between KAS and the client and answers the
  callback from its own credential store.
- Without the flag, KAS sends `_kiro/auth/getAccessToken` to the client 9+ times, from
  `initialize` onward (fixture `auth-callback`).
  - A failed reply ends the prompt with JSON-RPC `-32000 "Auth refresh callback failed: …"`.
  - It also sends a `session_info_update` with `_meta.kiro.kind: "display_error"` and
    `errorType: "TokenExpiredError"`, then `turn_end` with `stopReason: "error"`.
  - Mid-session expiry should produce this same shape.
- Refresh uses the same callback, so the wrapper handles it in-process. The probe could
  not force a token expiry; a long-session soak belongs to WS28-10.
- **Signed out:** the child exits with code 1 about 300 ms after spawn, before it answers
  `initialize`. Stderr reads `error: You are not logged in, please log in with kiro-cli
  login` (fixture `signed-out`).
  - The transport must race `initialize` against child exit.
  - Map that line to the remedy "Run `kiro-cli login`".
- Kleron never implements the callback and never reads Kiro's token files.

**2. Enforcement: client-vended execution plus Kleron policy on every permission
request.**

- **What runs through the client:** with `fs.readTextFile`, `fs.writeTextFile` and
  `terminal` advertised, Kiro routes `read_file`, `fs_write` (create and replace) and
  `execute_bash` through `fs/read_text_file`, `fs/write_text_file` and `terminal/create`.
  - This holds with `autopilot` on or off (fixtures `enforcement-client-caps`,
    `enforcement-autopilot-off`).
  - Without the client capabilities, the same tools run natively in KAS
    (`enforcement-native`).
- **What runs natively even when the capabilities are advertised**
  (`enforcement-other-tools`):
  - `list_directory` and `grep_search`, both read-only.
  - `delete_file`. It reads the file through the client to snapshot it, then deletes it
    in-process.
  - MCP tools.
- **Wire shape of `terminal/create`:** a single shell `command` string, no `args`, `cwd`,
  and `env` = [`KIRO_SESSION_ID`, `AWS_SDK_UA_APP_ID`]. Run it through a shell, and apply
  the command policy to the whole string.
- **Permission comes first.** `session/request_permission` precedes execution for writes,
  shell, delete, MCP calls and reads outside the workspace. Reads, lists and greps inside
  the workspace never ask.
- **Paths arrive un-normalized** (`/ws/../outside.txt`). Resolve before any root check.
- **Locked:**
  - WS28-6 advertises all three capabilities and enforces root confinement and the command
    policy inside the handlers. That is the hard boundary for read, write and shell.
  - WS28-7 runs the same policy and confinement on every `session/request_permission`
    before presenting it, and answers a Kleron denial with Kiro's `reject_once` option.
    That is the only Kleron gate for `delete_file` and MCP.
  - Native `list_directory` and `grep_search` stay under Kiro's own policy. This is a
    documented residual: they are read-only. Whether an out-of-root list or grep prompts
    was not probed; an out-of-root `read_file` does.
- **Cancel does not clean up terminals.** Kiro sends no `terminal/kill` or
  `terminal/release` and leaves `terminal/wait_for_exit` pending (fixture `cancel`).
  Kleron must kill and release every terminal the session owns on cancel, and settle the
  pending waits.

**5. Config.**

- **Initial values** go in `_meta.kiro` on `session/new`. KAS parses `modelId`, `modeId`,
  `effortLevel` and `shellType`; a plain `model` key is ignored silently.
  - Also parsed but not probed: `noReplay`, `replayLimit` and `policyPreset` (from the
    bundle schema).
  - Always send `shellType`. It suppresses the `_kiro/terminal/shell_type` probe, and
    without it Kiro cannot parse commands, so shell prompts lose their "always" options.
- **`session/set_config_option`** takes `configId` plus a string `value`.
  - IDs: `model`, `mode`, `autopilot` (`"on"`/`"off"`, not a boolean),
    `memoryReflection`, `contentCollection`, and per model `effortLevel` and `thinking`.
  - The response carries the full `configOptions`, and a `config_option_update` follows.
- **Invalid models are accepted silently** by both `session/new` and
  `set_config_option`.
  - The first prompt then fails with `-32000`,
    `data.errorType: "InvalidModelError"`, plus a `display_error` update
    (`config-invalid-new`).
  - Kleron must validate against the advertised options before applying.
- **Effort is per model.** The model option's `_meta.kiro` carries `hasEffort`,
  `effortLevels`, `defaultEffortLevel` and `thinkingToggleable`.
  - None of this account's 9 models has effort.
  - Setting `effortLevel` on such a model is a silent no-op.
  - Build effort choices only from `effortLevels`. Model options also carry
    `rateMultiplier` and `rateUnit: "Credit"` for the picker.
- **The model list can arrive late.** In one run, `session/new` returned no `model`
  option, and it appeared in a `config_option_update` on the first prompt. Catalog
  discovery (WS28-9) must merge `config_option_update`, not only read the
  `session/new` response.
- **`autopilot` does not gate tool approvals.**
  - Per-tool prompts appear either way.
  - `off` adds a turn-level "Review changes" `session/request_permission` after file
    edits (`toolCallId: "turn_approval_…"`, options `accept`/`reject`).
  - WS28-7 maps Kleron's permission modes onto that review step, not onto tool approval.

**9. Privacy: surface read-only, change nothing.**

- **`contentCollection` defaults to `enabled`.** It is a session config option, mirrored
  in `_kiro/governance/state.features.contentCollection`. KAS reads
  `KIRO_CONTENT_COLLECTION_ENABLED`.
  - The name implies Kiro may retain content to improve the service. The wire doesn't
    show what is retained.
  - Kleron never sets it or the env var. WS28-2 shows the live value read-only in the Kiro
    setup/diagnostic hint, pointing to Kiro's own settings.
- **Remote sessions:** `kiro-cli` hands KAS a remote-sessions endpoint (`app.kiro.dev`),
  and `initialize` advertises `sessionSources: [local, remote]` and
  `executionTargets: [local, cloud-sandbox]`.
  - Every probe session reported `source: "local"` and `executionTarget: local`.
  - Kleron never requests remote placement, ignores remote entries in
    `_kiro/sessions/changed`, and does not surface the feature.
  - Whether local session metadata syncs to `app.kiro.dev` was not observable on the
    ACP wire.

**10. Minimum version and engine detection.**

- **Minimum version:** `kiro-cli` **2.27.0** (KAS 0.66.22), the only version probed. Read
  it from `kiro-cli --version` during capability detection, alongside the
  missing-executable check. Below the minimum, disable the Kiro choice with the remedy
  "Run `kiro-cli update`".
- **V3 at `initialize`:** `agentCapabilities._meta.kiro.replayMarking === true`, a
  non-empty `extensionMethods`, no `agentInfo`, and two `authMethods`.
- **V2** (`kiro-cli acp` without `--agent-engine=v3`, fixture `engine-v2`): `agentInfo:
  { name: "Kiro CLI Agent", version: "2.27.0" }`, no `_meta.kiro`, `authMethods: []`,
  `embeddedContext: false`, `_kiro.dev/*` notifications and `kiro_*` mode IDs.
- Missing V3 markers fail the session start with "Kiro CLI is too old for ACP V3: run
  `kiro-cli update`".

### Recorded behavior

**Permissions (3).**

- **Options:** writes, delete and MCP offer `accept` (allow_once), `always-accept`
  (allow_always), `reject` (reject_once) and `always-reject` (reject_always). Shell offers
  the same unless Kiro cannot parse the command (`consent.persistableConsent: false`);
  then it offers only `accept`/`reject`.
- **`_meta.kiro`:** `toolId`, `consentRound`, and
  `consent: { capability: fs_write | shell | mcp | …, resource, askType: "implicit",
  workspaceRoot }`. Shell adds `command`. MCP adds `agentManagesTrust` and
  `mcpTool.identity`.
- **Mirror updates:** each request is mirrored by a `session_info_update` with
  `kind: "pending_interaction"`, and followed by `interaction_resolved`.
- **Rejection:** a rejected tool ends `failed`, with `rawOutput.message: "The user
  rejected this tool call."`. The turn continues to `end_turn` (`permission-reject`).

**Replay (4).**

- **Marking:** on `session/load`, every transcript update arrives *before* the load
  response and carries `_meta.kiro.replay: true`.
  - That covers user and agent chunks, plus the turn_start, turn_end, turn_completion and
    context_usage updates.
  - Replayed agent text comes coalesced, one chunk per message.
  - Live chunks carry a different key, `_meta.kiro.replayId`. Don't confuse the two.
- **One live update arrives unmarked:** a `config_option_update` precedes the load
  response. The response itself also carries `modes` and `configOptions`.
  - **Rule:** drop updates with `replay === true`. Don't blanket-suppress until load
    resolves.
- **Killed turns replay** as `turn_completion` with `status: "aborted"` and `turn_end`
  with `stopReason: "cancelled"`, including the partial text (`crash-reload`).

**Streaming (6).**

- **`session_info_update` kinds observed:**
  - `turn_start` and `turn_end` (`stopReason`).
  - `turn_completion`: `promptTurnSummaries[{ unit: "credit", usage, usedTools }]`,
    `elapsedTime`, and `status` of success, failed or aborted. Usage is credits only, with
    no token counts.
  - `context_usage` (`usagePercentage`), plus an unkinded context breakdown.
  - `focus_update` (`title`, `status`, `activity`).
  - `user_message_id_assigned`, `pending_interaction`, `interaction_resolved` and
    `display_error`.
- **Title:** the top-level `title` on `session_info_update`. It is first set to the
  truncated prompt, then to a generated title.
- **Tool calls:**
  - `kind` is read, edit, execute, search, delete or other.
  - Diff content is `{ type: "diff", path: "file:///abs", oldText, newText }`. Note the
    `file://` URI; `locations` and `rawInput` use plain absolute paths.
  - Shell content is `{ type: "terminal", terminalId }`, with the final
    `rawOutput.output` and `exitCode`.
  - Status is not monotonic: write tools start `in_progress`, drop back to `pending` while
    awaiting approval, then finish `completed` or `failed`.
- **Not seen:**
  - `plan`: KAS 0.66.22 has no emitter. Its todo-style tracking goes through an "Update
    Session Information" tool.
  - `agent_thought_chunk`: emitted only for reasoning operations, and no model on this
    account reasons. The fake agent can script it.
- **Image prompts work:** the model read "KLERON 42" from a PNG (`image`).
- **Extra notification:** `_kiro/system/notify { level, message }`, for example "high
  load".

**MCP (7).**

- **Attach:** `{ type: "http", name, url, headers: [] }` in `mcpServers` works on
  `session/new` and `session/load`. `_kiro/mcp/status` goes connecting → connected and
  lists the tools both times (`mcp-new`, `mcp-load`).
- **`server/discover`:** Kiro sends this nonstandard request to the MCP server before
  `initialize`. WS28-8 must check that Kleron's endpoint answers it harmlessly.
- **Permission:** every MCP call needs one (`capability: "mcp"`).
- **`authType: "oauth"`** is reported even for an unauthenticated server.
- **Global config:** the probe account has no global `mcp.json` and no powers, so
  global loading wasn't observed. Built-in global steering docs do load in every process.

**Isolation and lifecycle (8).**

- **Concurrency:** two concurrent processes in different cwds each saw only their own
  session and cwd. KAS rejects a second in-flight prompt for one session (from the
  bundle; not probed).
- **Cancel:** `session/cancel` settles the prompt within about 6 ms with `cancelled`, and
  the session stays usable.
- **SIGKILL:** emits nothing, and the pending prompt never settles. Kleron must settle the
  turn on child exit. `session/load` in a fresh process recovers the session.
- **Stopping:** stdin EOF often doesn't exit the child within 3 s. Stop by closing stdin,
  sending SIGTERM after a grace period, then SIGKILL.
- **Cold start:** `initialize` takes 0.4–0.8 s, and `session/new` another 0.2–0.45 s.
- **Memory:** an idle process tree uses about **465 MB RSS** (`kiro-cli` 60 MB,
  `kiro-cli-chat` 92 MB, KAS node 313 MB). That makes the idle reap
  (`kiro.idleTimeoutMinutes`) important. Revisit pooling if users keep many Kiro chats.

**SDK note for WS28-4.** The SDK's `client()` app keeps `_meta.kiro` intact on
`session/update` and on `session/request_permission`. It answers unregistered
agent-to-client requests (such as `_kiro/terminal/shell_type`) with a JSON-RPC error.
Kiro's `_kiro/*` notifications are delivered only to a handler registered with
`onNotification(method, parser, …)`; in the harness, unregistered ones were dropped without
errors.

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

**Implementation decisions (WS28-9, 2026-10-01):**

- **No Kiro mode sub-select in the first release.** Kleron's Plan maps to Kiro `plan`
  only when it is advertised; when it isn't, the Kiro agents carry an adapter without
  `plan`, so the composer hides it. Kleron's Default returns to the session's base mode
  (Kiro's advertised default, `vibe` today). `spec`, `quick-spec`, `bug-fix`,
  `autonomous` and custom agents stay unexposed. Revisit if the reviewer wants a
  sub-select.
- **Effort source:** each model value's `_meta.kiro.effortLevels` (when `hasEffort`), plus
  a live `effortLevel` option for the model it is advertised on. Only values that name a
  Kleron level (case-insensitive) reach the picker; Kiro's own token goes back on the
  wire. No such values means no picker. The WS24-9 ceiling clamps through `validEfforts`.
- **Discovery timing:** most captures carry the model list on the `session/new` response
  or a `config_option_update` just before it. Two (`basic-prompt`, `streaming`) received it
  only on the first prompt, which a throwaway session never sends. Discovery waits 2 s for
  a late list, then reports a retryable `no-models`. The next picker open retries, and
  live sessions fill the cache through `config_option_update`.
- **Agent ids** are `kiro:<model id>`, replacing the KIRO-1 seed `kiro-auto`.
- **Mid-session changes:** a model switch in the composer still ends the session, as for
  every brand. `session/set_config_option` (validated against the session's advertised
  values) applies the model and effort after `session/new`, after `session/load`, and
  when a late model list arrives.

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

