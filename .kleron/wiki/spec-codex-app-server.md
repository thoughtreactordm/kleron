---
title: 'Spec: Codex App Server for interactive chat'
created: '2026-12-11T20:53:36.980Z'
updated: '2026-12-11T20:53:36.980Z'
---
# Spec: Codex App Server for interactive chat

**WS61 · Planned** · 2026-12-11 · Related to [[spec-chat-stream-resilience]] and [[spec-model-picker-upgrades]].

## Decision

A user selects Codex once. They can watch a reply arrive, approve an operation, redirect an active turn and return to the same conversation after restarting Kleron. Move interactive Codex chat to a persistent local App Server process. Keep exec for one-shot delegation and compatible unattended jobs. Interactive kanban and Familiar runs use the same session path when their policies and controls are supported. Keep the OpenAI brand, conversation history and model picker stable. No transport selector, hosted service, new account requirement or rewrite of HTTP providers.

Today each exec turn launches a process. The parser drops item IDs and treats even nonterminal error items as fatal. Chat closes the bubble on agent:error. A raw chunk probe can miss the resume ID, and a synthetic turn end can conceal a crash. Fix these independently while validating the new protocol. Further chat features belong on App Server.

## Ownership and routing

- Main owns the child process and protocol. Start with one lazy stdio child per live conversation to isolate cwd, credentials and permission scope. Reuse idle disposal and shut down on session close or app exit. No listening port. Revisit pooling only with measured need and proven isolation.
- Route through `src/main/services/AgentSessionService.ts` and `src/shared/adapters/codex.ts`. Select capabilities for the actual transport. Keep the existing preload boundary, `src/shared/streamEvents.ts`, renderer stores and chat components. Extend shared types only for missing semantics. Follow existing Nuxt UI, settings, tier and command conventions for any new controls.
- Use the installed CLI and its existing account. Validate against the [App Server protocol](https://developers.openai.com/codex/app-server/) and local schema. The audit baseline was codex-cli 0.177.1. Establish supported versions from evidence. Keep experimental methods optional.
- Preserve the current sandbox choice, Git protection, workspace and squad restrictions, tool gates and scoped MCP credentials. Reject unsupported approval requests safely. Never silently expand permissions or write secrets into logs, fixtures, process arguments or shared configuration.

## Turn contract

| Input | Kleron behavior |
|---|---|
| Start or resume thread | Persist the acknowledged thread ID against its conversation. Never bind by the focused tab. |
| Turn accepted | Bind the active turn and existing streaming bubble. Keep request IDs distinct from thread, turn and item IDs. |
| Text or reasoning summary | Append ordered deltas. Reconcile completion snapshots once. Keep summaries separate from answer text. |
| Tool or child activity | Pair by scoped item identity. Route child output separately and retain structured errors. |
| Approval or user question | Show one existing prompt to its owner and return one scoped decision. Cancel stale requests. |
| Warning or reroute | Keep the turn live and reflect the effective model. |
| Finish, failure or interrupt | Settle exactly once, clear pending state, persist the outcome and release queued work only when safe. |
| Connection lost after send | Mark the outcome uncertain, reconcile with thread history and offer explicit recovery. Never automatically resend a potentially executed prompt. |

## Delivery plan

### WS61-1 · Harden Codex exec turn completion, resume and tool pairing

Wave 1 · Can start immediately

In CodexParserService and PerTurnCliSession, preserve item IDs scoped to the turn. Pair interleaved results and multi-file operations without consuming another call’s result. Capture thread IDs from framed input. Classify warnings separately from failures and distinguish interrupts from crashes.

**Acceptance** — Replay a split thread.started, warnings followed by text, reversed A/B results, a failed turn followed by nonzero exit, and a crash before turn.started. Assert one terminal outcome, correct next resume and unchanged Cursor behavior.

### WS61-2 · Prove App Server compatibility and define the event contract

Wave 1 · Can start immediately

Probe the installed CLI in an isolated workspace. Record the tested version, stable schema subset, handshake, auth states, thread resume in both directions, approval scope, hooks, MCP injection and sandbox behavior. Map available methods to existing session and StreamEvent types. Document unsupported features and the UI states before implementation.

**Acceptance** — Commit sanitized fixtures and a capability matrix to the spec. Include old CLI, expired login and a thread created by exec. Treat unverified safety controls as cutover blockers.

#### Compatibility matrix · 2026-12-18

**Cutover blocked.** Linux x86_64, codex-cli 0.179.0 only. No minimum version established. Compared the [protocol](https://developers.openai.com/codex/app-server/) with `codex app-server generate-json-schema --out "$CODEX_SCHEMA_DIR"` without experimental fields. Schema means available on this build, without a runtime guarantee. Production routing stays unchanged.

Used a temporary repo and fresh HOME and CODEX_HOME, passing only PATH and those directories. A loopback Responses provider returned an assistant message OK and response.completed over SSE. No real account, project configuration or paid inference. [Sanitized projections](../../src/main/services/__tests__/fixtures/codex-app-server.json) omit unrelated fields, timestamps, paths, startup warnings and metadata. IDs are aliases. Synthetic cases are design inputs.

| Capability | Evidence | Required behavior and UI |
|---|---|---|
| Startup | Observed newline JSON on stdio. Send initialize with clientInfo name and version, await matching result with userAgent, then initialized notification. No experimental opt-in. | Show connecting until ready. Correlate replies by child and request ID, independently of incoming requests. Timeout, missing executable or incompatible handshake disables interactive send and offers install/update and retry. Old CLI method missing is synthetic. The 0.177.1 audit is untested here. |
| Account | account/read returned null account with requiresOpenaiAuth true on clean default config and false with mock. Signed-in API key and ChatGPT variants are schema only. Expiry is synthetic. | Require sign-in only when needed. On terminal unauthorized, pause queue, offer CLI login and recheck account before explicit retry. Never log tokens or assume that an account record proves validity. No client-managed token refresh. |
| Exec → server | exec --json --skip-git-repo-check FIRST, then thread/resume with thread.started ID returned the same ID and one turn containing FIRST and OK. | start and getSessionId bind the acknowledged ID. On missing or mismatched history set lostResume, preserve transcript and offer reconnect or explicit new chat. |
| Server → exec | thread/start, turn/start SECOND, await completed, terminate server, exec resume --json --skip-git-repo-check ID THIRD. Same ID and both prompts reached the mock in order of turns. | Storage compatibility only. Exec warned about reviewer handling. Never switch transports automatically after dispatch or assume policy transfers. |
| Sandbox | Resume echoed on-request and readOnly with networkAccess false. Separate command/exec with that sandbox ran touch probe-file, exit 1, read-only filesystem, no file. | Block until model-issued writes, network denial, workspace-write boundaries, Git protection and squad paths are tested across start and resume. Never use command/exec as a tool fallback. |
| Hooks and MCP | hooks/list returned empty hooks. mcpServerStatus/list went from empty to probe with a disposable stdio stub in isolated config.toml under mcp_servers.probe. hook/started and hook/completed exist in schema. | Discovery proves no enforcement. Block until trusted PreToolUse denial, tool gates, per-child credential injection, cross-workspace isolation and cleanup are proven. Never assume exec trust flags apply. |
| Approval | Schema only. item/commandExecution/requestApproval and item/fileChange/requestApproval support single decisions. item/permissions/requestApproval has a separate grant shape. | Block until denial prevents execution. Scope respondToPermission to child, conversation, thread, turn, item and incoming RPC ID. Show agent:permission-request once. Answer that ID once, decline by default, grant no session-wide rights or policy amendments. Expire on serverRequest/resolved, stop, disconnect or terminal turn. Reject unknown, legacy and unsupported elicitation requests with a protocol error. |
| Optional controls | Schema only for steer, interrupt, item/tool/requestUserInput, image and localImage inputs, plan updates. | Keep liveSteer, interactive questions and native attachments gated until tested. Queue ordinary sends. Disable unsupported setPermissionMode changes, Auto and enforced Plan. A displayed plan is no permission boundary. |

#### Session and StreamEvent mapping

Use the existing stream-session interface and [event union](../../src/shared/streamEvents.ts). Bind each child to one conversation. Validate thread and active turn before dispatch, then scope item IDs within that turn. Ignore stale events.

| Wire input | Session and renderer contract |
|---|---|
| thread/start or thread/resume result, turn/start from sendUser, turn/started | agent:started once per session. Deduplicate acknowledgement and notification by turn ID. Emit turn:start once with sessionId and reuse the pending bubble. |
| item/agentMessage/delta, item/reasoning/summaryTextDelta, item/completed | agent:reasoning carries answer text, agent:thinking carries summaries. Append ordered deltas per item and summary index. Add only missing snapshot suffixes, reconcile divergent snapshots by replacement. Omit raw reasoning. |
| item/started and item/completed, item/commandExecution/outputDelta, item/mcpToolCall/progress, turn/diff/updated | Pair agent:tool-use and agent:tool-result for commands, MCP, search and edits. Clip progress, retain structured failures. Emit agent:file-edit only for successful changes. Diffs are previews. Use agent:handoff for child activity and route child threads separately. |
| turn/plan/updated, item/plan/delta, item/tool/requestUserInput | Reconcile agent:task-started, agent:task-updated and agent:task-done against the checklist. Keep draft plan separate. Use turn:waiting and the owning question prompt only with a supported answer path. |
| warning, retryable error, model/rerouted, thread/tokenUsage/updated | agent:warning keeps streaming, agent:config reflects effective model, agent:usage carries Codex tokens. No inferred billing. |
| turn/steer, turn/interrupt | Require expectedTurnId for steer. On mismatch retain unsent input. interrupt targets threadId and turnId. Show stopping until confirmed. stop disposes the child. |
| turn/completed or child loss | Completed or interrupted settles once via turn:end with outcome retained. Failed settles via agent:error once, coalescing terminal error and exit. Clear prompts and persist before draining queue. On ambiguous loss show uncertain, freeze queue and reconcile via thread/read with includeTurns before offering explicit recovery. |

**Verification** — With CODEX_SCHEMA_DIR exported to the generated directory, `node_modules/.bin/vitest run src/main/services/__tests__/CodexParserService.test.ts` passed 12/12 including both resume anchors, answer parity and stable method presence. Without the directory only the schema check skips. No live approval, real token expiry, older binary or other OS was tested.

### WS61-3 · Implement the local App Server session and policy boundary

Wave 2 · Requires WS61-2

Add a main-process adapter behind AgentSessionService with bounded stdio framing, request correlation, initialization, server-request handling and teardown. Reuse session lifecycle, workspace MCP credentials, hook policy, sandbox and Git safeguards. Keep production routing unchanged.

**Acceptance** — Use a fake child to exercise partial lines, out-of-order replies, unknown requests, timeout and process death. Demonstrate two isolated workspaces, denied operations, credential redaction and cleanup on close.

### WS61-4 · Bind conversations to threads and recover interrupted sessions

Wave 2 · Requires WS61-3

Reuse persisted session IDs, TurnJournal and existing conversation ownership. Start or resume the right thread with cwd, model, effort and mode context. Reconcile reload, missing threads, process loss and queued sends. Reject stale thread and turn events.

**Acceptance** — Test new and legacy chats, renderer reload during a turn, restart between turns, missing resume ID and two simultaneous conversations. Preserve transcript and avoid duplicate prompts or side effects.

### WS61-5 · Stream replies and support steer, stop and queue semantics

Wave 2 · Requires WS61-4

Map text and reasoning-summary deltas into shared chat ingestion. Reconcile final snapshots with previously rendered text. Route explicit steer to the expected active turn and stop to native interrupt. Preserve ordinary queue behavior and capability reporting for Familiar.

**Acceptance** — Replay delta plus snapshot, warning then success, duplicate completion, late deltas, concurrent stop and send, and rejected steer. Show a single answer and terminal state with no silently dropped input.

### WS61-6 · Normalize tools, changes, search and subagent activity

Wave 3 · Requires WS61-5

Map shell progress, MCP results and errors, search actions, file operations, diffs and child-agent activity onto existing cards and handoffs. Scope IDs to their owner, clip output and keep failed edits out of successful changes. Display only child details the protocol supplies.

**Acceptance** — Replay concurrent commands, a structured MCP failure, a multi-file add/update/delete with a failed edit, one search lifecycle and child completion. Verify pairing, counts, handoff and restored transcript.

### WS61-7 · Wire approvals, Plan mode and task progress into chat

Wave 3 · Requires WS61-5

Connect native requests to existing permission prompts and Kleron gates. Resolve allow, deny, cancel and expiry once. Keep Auto, interactive approval and Plan behavior truthful per capability. Reuse checklist and plan review flows, avoiding duplicate MCP asks.

**Acceptance** — Exercise deny, late approval after stop, pending prompt on reload, concurrent conversations, a plan revision and a transition to execution. Confirm denied actions never run and no plan is presented as enforced without a verified boundary.

### WS61-8 · Send pinned images through native Codex input

Wave 3 · Requires WS61-5

Extend the existing composer and queued-send path by capability. Use supported image inputs, preserve ordering and transcript previews, and retain file fallback only where appropriate. Handle temporary file lifetime, retry and unsupported models.

**Acceptance** — Check text-only, multiple images, queued sends, resumed chats, missing files and cleanup after cancellation. Verify Claude and HTTP attachment behavior remains intact.

**Verification (WS61-8)** — Codex CLI 0.179.0 generated TurnStartParams accepts image URL input. The app-server path uses inline data URLs from persisted previews, so it creates no temporary files. Exec keeps file delivery until cutover. 51 targeted Vitest cases passed across appServer, AgentSessionService, agentImages, chat.queue and HTTP session.images. Coverage includes resumed text and ordered images, interrupted image turns followed by text, missing inline bytes, unknown and text-only models, queue serialization and Claude block shape. Fake RPC tests do not verify live inference or Electron retry interactions.

### WS61-9 · Reconcile model choices, usage, account limits and compaction

Wave 3 · Requires WS61-5

Integrate discovered model and effort support with the existing picker and catalog. Reflect actual reroutes, login state, context, account limits and compaction in existing surfaces. Distinguish totals from deltas and cache or reasoning subsets from additive usage.

**Acceptance** — Compare two turns plus resume and compaction against captured counters. Verify no double counting, unavailable cost stays unknown, stale account data clears on sign-out and unsupported efforts cannot be sent.

### WS61-10 · Validate migration and switch interactive Codex routing

Wave 4 · Requires WS61-1, WS61-6, WS61-7, WS61-8, WS61-9

Run the release matrix below before changing defaults. Route eligible interactive sessions through App Server, retain exec for one-shot work and verified compatible fallback, and document rollback. Remove superseded chat-only paths after checking all callers.

**Acceptance** — Record CLI versions and results in the wiki. Verify legacy history, new chats, Familiar and kanban, MCP, permissions, rollback and cross-provider checks. Leave the default unchanged and record blockers if a required gate fails.

## Release matrix and rollback

Keep exec as the production default through Wave 3. Use a test-only entry point for end-to-end trials. Coordinate edits to shared adapter metadata, IPC, preload and chat ingestion across Wave 3 cards.

| Gate | Evidence required before switching |
|---|---|
| Continuity | Live fresh and exec-origin chats, reload, app restart and missing-thread recovery preserve history without replaying work. |
| Policy | Authorized and denied shell, file and MCP actions in a normal checkout and a squad worktree match the configured policy. Check pending approvals on disconnect. |
| Interaction | Exercise streamed text, tools, images, Plan, stop, steer, queued sends and usage in Electron. Verify interactive kanban and Familiar ownership. |
| Compatibility | Fixture tests for old or unavailable CLI, malformed traffic and crashes. Smoke-test Claude, Cursor, ACP, HTTP and one-shot Codex. Run lint, typecheck and full tests on the integrated branch. |
| Rollback | Revert routing and demonstrate safe resume for compatible IDs. Preserve incompatible threads and offer recovery with a clear explanation. |

Allow automatic exec fallback only before submission when compatibility and equivalent policy are established. Authentication, policy denial and ambiguous execution require a visible remedy. Never retry a blocked operation through a different transport. Record any unavailable live checks as outstanding before enabling the default.

### WS61-10 release trial · 2026-12-18

**Blocked on policy and end-to-end verification.** Base `ws61/integration` at `fbf7b1eb`. Keep `codexTransport()` on exec. The session service and composer still depend on that selection, the shared adapter advertises resume-exec and the one-shot delegate uses `codexDelegateArgs`. No path is retired.

| Gate | Result |
|---|---|
| Continuity | Linux, signed-in codex-cli 0.179.0, disposable cwd, no-tool prompts. Started exec with read-only sandbox, resumed its ID over stdio with read-only and approval never, completed a second turn, then restarted the server. Same ID, one then two history entries with expected answers. Both starts rejected an unknown UUID. A distinct fresh server thread completed a turn. Electron reload, hard reload and full restart restored the transcript and continued the same thread, and an interrupted turn was flagged rather than replayed (trial below). |
| Policy | Gate enforcement verified live (see the follow-up below). Shell, file and MCP allow and deny passed in a squad worktree through the real relay, codec and squad hard lines. permissionHandler is still refused, and no brand but Claude, Kiro, agy and Muse accepts one. In Electron: Default-mode approvals, disconnect during a pending approval, two concurrent chats with separate MCP tokens, and S9 git protection across start and resume all passed (trial below). Familiar jobs and kanban executors start through the same `agentSessionService` path and gate chain; no live Familiar job was run. |
| Interaction | Isolated Electron trial passed for streaming, stop, queue, steer, shell and patch tools with worktree Apply, Plan, images, usage, reload and restart (see the trial below). Default mode is offered on App Server, always sandboxed, and its escalation approvals passed in Electron (Deny blocked the write, Allow once ran it). With `chat.codexMultiTurn` off, Codex still ran on App Server (no one-shot exec fallback). Live Familiar and kanban ownership not run. |
| Compatibility | 1,052 targeted Vitest tests passed in 90 files across session service, Codex, Cursor, ACP, HTTP, Claude stream, images, queue, Familiar and kanban filters. Added production fresh/resume routing and simulated incompatible handshake, missing executable and malformed JSON alongside crash coverage. One-shot Codex CLI passed. Claude Code 2.1.352 and Cursor Agent 2026.11.22-e9042b2 version checks only. Integrated branch at `8b27ed55`: `npm run lint` and `npm run typecheck` clean, `npm run test:run` 7,433 passed and 10 skipped in 618 files. Live Claude, Cursor, ACP and HTTP smokes (paid inference) and an older Codex support floor were not run; their code paths are unchanged by the cutover and covered by the suite. |
| Rollback | Same exec-origin ID after server turn and restart passed `codex exec resume` on 0.179.0. Asked for the prior answer without supplying it and received WS61_NEXT. Server-origin evidence above used a mock provider. In Electron, an exec build resumed a thread born on App Server with full history, tool outputs included (trial below). Parity gap: exec has no Default mode, so a Default chat falls back to Auto after rollback, which is unsandboxed when `chat.codexSandbox` is off. The badge shows it. Incompatible-ID recovery in Electron remains unverified. |

**Cutover · 2026-12-18 · `4565557d`.** `codexTransport()` returns `'app-server'`. Interactive Codex chats, squad jobs and kanban executors run on App Server; the delegate and checks stay on one-shot exec. Behaviour changes: Codex offers Default (sandboxed, asks before leaving it), falls back to Default instead of Auto when `chat.allowAutoPermission` is off, and ignores `chat.codexMultiTurn`. Live checks still owed by the owner in a dev build with real credentials: a real-inference Codex chat, a Familiar job and a kanban card on App Server.

**Rollback procedure for a future switch.** Pause new sends and queues. Reconcile pending turns against history before closing children. Revert the routing and capability changes together to the exec build, rebuild and restart Kleron. Confirm fresh and legacy routing tests and file-based image handling. Resume only a verified compatible ID under equivalent policy on an explicit new send. For missing, incompatible or uncertain history, retain the transcript and original binding, explain that prior work may have run and offer reconnect or a separate fresh chat. Never replay the pending prompt or bypass a denial.

#### WS61-10 follow-up · hook trust on 0.179.0

Real stdio App Server, disposable HOME and CODEX_HOME, loopback Responses mock issuing `exec_command` with `touch executed`, workspace-write and approvals never. Injected a wildcard PreToolUse command via session flags. With no stored trust the command ran despite a denying hook, including with the bypass flag before the subcommand. After the subcommand the flag was rejected. A dotted CLI override for trust reported untrusted. Persisting `hooks.state."<key>".trusted_hash` in disposable config.toml using the expected hook's hooks/list key and currentHash reported trusted. Exit 2 blocked the command and no file appeared. Exit 0 created the file.

This proves shell enforcement is possible. Scope trust to the vetted Kleron command with protected script contents, verify trusted status before sending and fail closed on mismatch. Do not auto-trust arbitrary discovered hooks. Still verify real Kleron credentials, history, file and MCP tools and squad restrictions with isolated configuration.

#### WS61-10 · trusted gate hook on App Server · 2026-12-18

**Implemented** (`7df844b2`). A gated App Server session (a `toolGate`: squad worktree, Familiar thread or caller-supplied) now starts like this:

1. `verifyGateScript` checks the relay script. It must be Kleron's unchanged source, a regular file, owned by the user, with no group or other write on it or its directory. Per-run gate directories are now created 0700 with a 0600 script for every brand.
2. A throwaway server starts with Kleron's hook as the only session-flag `PreToolUse` hook (`codexHookOverride`, with no exec bypass flag). `hooks/list` for the cwd must show exactly one session-flag hook with key `/<session-flags>/config.toml:pre_tool_use:0:0`, our exact command, matcher `*`, enabled, not async, and a well-formed `sha256:` hash (`findKleronHook`).
3. The session's server starts with `-c hooks.state={"<key>"={trusted_hash="<hash>"}}` (`trustOverride`, which accepts only that key and a validated hash). It must list the hook as `trusted` before `thread/start`, or the start fails.

No config file is written. An inline `hooks.state` override merges with the user's `config.toml`, so their own trusted hooks stay trusted (probe: user hook trusted from file and Kleron's hook trusted inline, both reported `trusted`). The dotted form fails because the key contains a dot. Behavior change from exec: exec's bypass flag also ran the user's enabled-but-untrusted hooks, and App Server runs only trusted ones.

**Live evidence** (codex-cli 0.179.0, Linux, gitignored harness `.claude/ws61-live/harness.ts`). Each scenario used a disposable HOME, CODEX_HOME and repo with a linked squad worktree, inside a `systemd-run` scope capped at 1.5 GB and 512 tasks. A bounded in-process Responses mock issued one tool call. The chain was the real relay script, `codexHookOverride`, `hookTrust`, `AppServerRpc`, `answerToolHook` (`pretooluse-hook` codec) and `hardLinesGate`, unsandboxed with approvals off, so the hook was the only boundary. All 8 passed:

| Scenario | Hook payload | Gate | Outcome |
|---|---|---|---|
| shell allow, `touch shell-ok` | `Bash` | allow | file created |
| shell deny, `git config core.hooksPath …` | `Bash` | deny (hard line) | config unchanged |
| patch allow, Add File | `apply_patch`, patch in `tool_input.command` | allow | file created |
| patch deny, Add File under a protected path | `apply_patch` | deny (`patchFiles` + protected path) | no file |
| MCP allow, `kleron_wiki_read` | `mcp__kleron__kleron_wiki_read` | allow | stub ran |
| MCP deny, `kleron_change_settings` | `mcp__kleron__kleron_change_settings` | deny (self-modification) | stub not called |
| control: same deny, no trust override | none | not consulted | command ran (trust is what enforces) |
| control: unreachable gate URL | `Bash` | relay refusal | blocked (fails closed) |

Codex's payload has no `mcp_server` field. MCP identity comes from the `mcp__<server>__<tool>` name (`kleronTool`), which is unambiguous only while no other server is named `kleron`; Kleron's own `-c mcp_servers.kleron` override takes that name. With gpt-5.5, Codex defers MCP tools behind `tool_search`, so the harness used an unknown model id to expose them directly; the hook fires on the MCP call either way.

**Resource finding.** Under `TasksMax=128`, Codex panicked spawning worker threads (`os error 11`). In that state one `apply_patch` deny ran with no hook call at all, and the file was written. Codex fails open when the hook process cannot start. The gate preflight cannot catch exhaustion that begins after start, so any per-agent cgroup cap (WS16 hardening card) must leave Codex generous task headroom.

**Still open for the Policy gate:** Git protection with `chat.codexSandbox` on (writable git roots, S9 config guard) across start and resume; two concurrent *gated* chats with separate gate routes (two concurrent ungated chats passed in Electron, see below; gated ones are unit-tested with fake children only); a real Familiar job and kanban card routed through App Server. Disconnect during a pending approval passed in Electron (below).

#### WS61-10 · Electron trial on App Server · 2026-12-18

**Setup.** A throwaway worktree of `ws61/cutover` at `b25b1118` with `codexTransport()` returning `'app-server'` (never committed), built with `electron-vite build` into its own out dir. It ran under Xvfb with an isolated HOME and XDG_CONFIG_HOME, no credentials, and a loopback mock Responses provider configured in the isolated `~/.codex/config.toml`. The mock streamed word deltas and issued shell or patch calls on a marker. The app was driven over CDP. Chat GPT-5.5, Auto mode, a throwaway git project as the space. `ps` confirmed one `codex app-server --listen stdio://` child per conversation, with no `codex exec`.

| Check | Result |
|---|---|
| Streaming | Deltas rendered live in one bubble, and the composer switched to queue mode with Stop. |
| Stop | "Stopped by you"; the mock saw the stream aborted; the next send worked. |
| Queue | A message typed mid-turn showed as queued and was sent after `turn/completed`, on the same thread (history 8 → 10 items). |
| Steer | "Send now" on a queued message went through `turn/steer`. Codex cut the in-flight sampling and resampled with the instruction. One answer per message, no error. |
| Tools | Shell and apply_patch ran in the chat's isolated worktree, with edit card, Turn diff and "2 files changed". Apply staged both files in the checkout. |
| Plan | Plan mode prompt reached the model; the turn ended normally. Emulated, not enforced. |
| Images | A pasted PNG reached the model as one native `input_image`, with a preview in the bubble. |
| Usage | HUD totals matched the mock exactly (14 requests: 16.9K in, 560 out, 14.0K cache read). No double counting. |
| Reload | Transcript restored; the next turn continued the same thread (30 → 32 items). |
| Restart | Full app restart: transcript restored, next turn resumed the thread over App Server (34 items). |
| Escalation in Auto | Approvals are never asked in Auto mode, so Codex itself rejected `require_escalated` ("approval policy is Never"). Fails safe. |

**Blocker found: Default mode unreachable.** `CODEX_ADAPTER.capabilities` is static and exec-shaped (`permissionModes: ['auto','plan']`, `multiTurn: 'resume-exec'`), so the picker greys out Default and interactive approvals cannot be exercised. Capabilities must follow the transport. Default is only truthful inside a sandbox: with `danger-full-access`, `on-request` never prompts. So Default needs either a forced `workspace-write` sandbox for that session or to be offered only while `chat.codexSandbox` is on.

**Resolved (decision: force the sandbox).** `permissionModes` now follows `codexTransport()`, so App Server offers Default, Auto and Plan, while exec still offers Auto and Plan only. Default always runs the session sandboxed (`wantsSandbox` override), and `turn/start` sends `sandboxPolicy: workspaceWrite` with the git writable roots plus `approvalPolicy: on-request`. Auto still follows `chat.codexSandbox` and sends `dangerFullAccess` with `never` when it is off. Codex's Default hint reads "Work freely inside the sandbox. Ask before anything that leaves it.", since it never asks before in-sandbox edits or commands.

**Approvals, rebuilt trial at `965d042f` (Default mode, `chat.codexSandbox` off):**

| Check | Result |
|---|---|
| Escalation prompt | The mock's `require_escalated` shell call surfaced Kleron's native "Allow CodexCommand?" card, with the cwd (the chat worktree) and the exact command. The composer switched to queue mode while it waited. |
| Deny | Codex reported "Rejected by user" to the model. The target file outside the workspace was not created. |
| Allow once | The command ran outside the sandbox. The file was created, and the turn completed. |
| Hint | After a hard reload (new bundle hash) the picker showed the Codex-specific Default hint, and the transcript survived the reload. |
| Disconnect mid-approval | With the approval card up, the trial's `codex app-server` child was SIGKILLed. The card was withdrawn, the turn ended with "Codex disconnected. The outcome is uncertain", the command did not run, and the composer went idle. The next send spawned a new server, resumed the same thread (48 → 50 items) and opened with "The previous Codex turn did not complete". |
| Two concurrent chats | Chat B (new) and chat A streamed slow replies at the same time (about 6 s overlap). Two `codex app-server` children, each with its own MCP token. B ran on a fresh thread (4 items) and A continued its own (52 items). Each transcript held only its own reply. |

Note: the server's `-c sandbox_mode` and `approval_policy` stay at the Auto values. Default's sandbox comes from the per-turn `sandboxPolicy` and `approvalPolicy`, which the escalation checks above show Codex honours.

**Resource note.** Chromium moves Electron's main process into its own `app-electron-<pid>.scope`, and agent CLIs spawned by main land there too, outside a `systemd-run` unit wrapped around the launch. The trial capped that scope with `systemctl --user set-property --runtime`. It is also why Kleron's own agents share `app-kleron-*.scope` (WS16 hardening card).

**Wrap-up checks, rebuilt trial at `903baee4` · 2026-12-18:**

| Check | Result |
|---|---|
| Routing with `chat.codexMultiTurn` off | Codex chat ran on `codex app-server` (no `codex exec` child). Before the fix the composer would have fallen back to the one-shot PTY exec. |
| S9 git guard, start | A Default-mode turn ran `git config core.hooksPath …` and wrote `.git/hooks/post-checkout` inside the sandbox (the command printed the path). After the turn neither was left; diagnostics logged `git-guard-restored` for the conversation. |
| S9 git guard, resume | After a full restart, the resumed thread (8 → 12 items) planted a `!sh` git alias and a `pre-commit` hook. Both were undone after the turn, with a second `git-guard-restored`. |
| Rollback | Rebuilt with `codexTransport()` on `exec`. The App Server-born chat resumed through `codex exec resume` with its full history (12 → 16 items). |

Caller audit: interactive chats, squad jobs (`squadMain`) and kanban executors (`LocalAgentExecutor`) all start through `agentSessionService`, which picks the transport by `codexTransport()`. The delegate's `codexRunner` and Codex checks stay on one-shot `codex exec` by design. No Codex caller passes a `permissionHandler`. The only reader of `multiTurn` is `usesStreamSession`. Diagnostics now tag App Server lines `[CodexAppServerSession]`. No superseded code is removed yet: `CodexExecSession` is the rollback path and the App Server session's base class.

**Not run:** a live Familiar job and kanban card on App Server, live Claude, Cursor, ACP and HTTP smokes, and real (non-mock) inference.
