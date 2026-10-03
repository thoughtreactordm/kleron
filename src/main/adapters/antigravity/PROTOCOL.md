# Antigravity Cascade protocol notes

Distilled from live reverse-engineering probes against a running Antigravity
`language_server` process. These are the findings that would cost real time
to rediscover — required fields only visible via a live 400/500, and two
placements that look plausible but are proven dead ends. Everything here is
either `[LIVE]` (confirmed against a real server) or `[DESCRIPTOR-ONLY]`
(schema-derived, never exercised) — treat the latter as a hypothesis, not a
fact, and check the relevant source file's own annotations before relying on
it.

## Transport

Antigravity's local backend speaks Connect-RPC-over-HTTP/JSON (not gRPC-web
framing — plain JSON body in, JSON parsed out) at
`/exa.language_server_pb.LanguageServerService/<Method>` over self-signed
HTTPS on `127.0.0.1`, authorized by an `x-codeium-csrf-token` header. This is
transport-layer only — it has nothing to do with the user's Google account
and is not a secret worth protecting; it's generated fresh by whichever
process (Antigravity itself, or us) starts that particular server instance.

## Required fields, discovered only by a live 400/500

- `StartCascade` needs `source` and `trajectoryType` set — omit either and
  the server responds `400 CortexTrajectorySource is unspecified`.
- `SendUserCascadeMessage` needs `cascadeConfig.plannerConfig.requestedModel`
  — omit it and the server responds
  `500 neither PlanModel nor RequestedModel specified`.

## Two proven dead ends — do not rediscover these the hard way

- **System prompt under `customAgentSpec`**: rejected outright with
  `HTTP 500 ("CustomAgentSpec is only allowed to specify builtin_agent...")`.
  The turn never reaches the model — a system prompt sent this way breaks the
  turn, it does not get silently dropped.
- **`plannerConfig.maxOutputTokens`**: parsed and echoed back by the server,
  but silently ignored. Tested to the extreme live: setting it to `1` still
  produced a 2,373-token response. The field that actually bounds a response
  is `plannerConfig.completionConfigOverride.maxTokens` — confirmed twice
  live (a too-small value produces `STOP_REASON_MAX_TOKENS`; a workable value
  completes cleanly).

## The working system-prompt path — `[LIVE]`

Attach at `cascadeConfig.plannerConfig.promptSectionCustomizationConfig`
(field 41 — `SendUserCascadeMessage`), built by
`buildAppendPromptSectionsConfig()` in `cascadeSystemPrompt.ts`. Confirmed by
a live canary: a marker token injected this way came back in the model's own
reply. This is additive — the built-in agent's own prompt sections stay
intact.

## MCP config path — `[LIVE]`, plus a real caching gotcha

Registering an MCP server for a Cascade turn works at
`cascadeConfig.plannerConfig.customizationDiscoveryConfig.mcp.servers` (built
by `cascadeMcpConfig.ts`) — the model lists the registered tools by name on
its next turn. The alternative placement,
`StartCascadeRequest.customAgentSpec.launchedMcpServers`, is accepted with
`200` but has zero observable effect (`GetMcpServerStates` stays `{}` before
and after) — a proven dead end, kept here only so it isn't retried.

**Caching gotcha**: the language server caches ONE MCP client connection per
**server name**, across the entire IDE — not per conversation. If two
Cascade conversations both register a server literally named e.g. `"kleron"`,
the second conversation's tool calls can silently ride on the first
conversation's cached connection and credentials. `session.ts` sidesteps this
by giving every conversation its own unique `serverName` (derived from its
Kleron MCP session token), rather than trying to correlate after the fact —
Antigravity does stamp `params._meta["antigravity.google/conversation_id"]`
on every tool call, which is the alternative fix if a fixed, human-readable
server name is ever needed.

Antigravity's MCP client is Streamable-HTTP only — no SSE, no stdio.

## Cancellation semantics

A cancelled generation transitions to `status: DONE` with
`stopReason: STOP_REASON_CLIENT_STREAM_ERROR` — **never** `status: CANCELED`.
Watch `stopReason`, not `status`, to detect a cancelled turn.

## Per-model token ceilings — `[LIVE]`

`GetAvailableModels`'s `ModelDetails.maxTokens` is the **context window**;
`ModelDetails.maxOutputTokens` is the **output ceiling** — two different
fields the server does not name intuitively (`maxTokens` reads like an output
cap everywhere else, but here it's the context window). Every current Gemini
agent model reports a 1,048,576-token context window; 25 of 26 report a
65,536-token output ceiling. `models.ts` keeps these in separate fields
(`contextWindowTokens` / `maxOutputTokens`) deliberately, so a consumer never
mistakes one for the other.

## Interaction modes — `'ask'` is `[LIVE]` for `run_command`, 2026-09-16

Probed against a real, already-running standalone hub (attached, not
spawned) with `interactionMode: 'ask'` on `gemini-3.7-flash-high` (the
catalog's `gemini-3-flash-agent` — this port's `DEFAULT_GEMINI_MODEL_KEY` at
the time of this probe; the default is now `gemini-3.8-flash-high` —
is server-deprecated as of this probe: `GetAvailableModels` still lists it,
but a turn against it returns only the text "Gemini 3.5 Flash is no longer
available. Please switch to Gemini 3.7 Flash in the latest version of
Antigravity." and completes with no tool call. This is a live-service
regression unrelated to interaction mode — flag for whoever owns
`models.ts`).

**File writes do NOT gate.** A `write_to_file` turn (create `probe.txt` in
the tracked workspace) ran to completion with no `WAITING` step at any point,
identically to `'auto-allow'`. `'ask'` mode protects shell commands, not file
edits, at least for edits inside the tracked workspace (writes outside it —
a materially different risk surface — were not tested).

**`run_command` DOES gate**, but through the `permission` arm, not the
`runCommand` arm the tool name suggests. A `run_command` turn produced this
`WAITING` step (`stepIndex` shown is the trajectory's absolute step index,
matching `AntigravityCascadeProtocol`'s own `cursor + i`):

```jsonc
// Step.requestedInteraction (also mirrored at step.metadata.sourceTrajectoryStepInfo.{trajectoryId,stepIndex})
{
  "permission": {
    "resource": { "action": "command", "target": "echo probe-command-test" },
    "persistSuggestionType": "PERSIST_SUGGESTION_TYPE_SUGGESTED",
    "suggestedPersistPattern": "echo probe-command-test",
    "actionDescription": "Running command",
    "triggerSource": { "type": "TYPE_DEFAULT_GRANT", "detail": "command(*)" }
  }
}
```

Note `step.metadata.preToolHookResults: [{"decision":"allow"}]` was already
present on this same WAITING step — an internal pre-tool hook had already
decided "allow", yet the step still parked pending the client's own answer.
Don't mistake that field for a gate a caller can rely on; the WAITING status
is the only reliable signal.

Answering it via `HandleCascadeUserInteraction`:

- **Allow**: request `{trajectoryId, stepIndex, permission: {allow: true}}`
  → `200 {}` → the step's `run_command` result step landed (`exitCode: 0`,
  `combinedOutput`) and the turn completed normally with the model narrating
  the result.
- **Deny**: request `{trajectoryId, stepIndex, permission: {allow: false,
  userDenyInstruction: "The user declined this command."}}` → `200 {}` → the
  tool call resolved as a `tool_error` whose message embeds the deny
  instruction verbatim (`"permission check failed for command ...: user
  denied permission to run command: ... The following instruction was
  provided by the user as an alternative: The user declined this
  command."`), and the turn completed normally (NOT cancelled) with the model
  acknowledging the denial and asking how to proceed.

Both confirm `trajectoryId`/`stepIndex` resolution in
`AntigravityCascadeProtocol` already works correctly as implemented — no fix
needed there. `filePermission`, `askQuestion`, `mcp`, `approvalInteraction`,
`elicitation`, `runCommand`, and `'deny-all'` remain `[DESCRIPTOR-ONLY]` —
none were observed in this probe. Do not surface those as a user-facing
option until they've been probed live.

`session.ts` wires this: `setPermissionMode()` maps `acceptEdits` /
`bypassPermissions` → `'auto-allow'`, everything else (`default`, `plan`) →
`'ask'`, and the resulting `permission`-kind WAITING step is answered through
the same Kleron MCP broker / `agent:permission-request` round trip every
other gated tool call in Kleron already uses.

**Not yet reachable from the UI**: `src/shared/adapters/antigravity.ts`'s
`capabilities.nativeInteractionTools` is still `false`, and `permissionModes`
is still `[]`. The renderer's `syncPermissionMode()` skips the
`claudeStream:setPermissionMode` IPC call entirely unless
`nativeInteractionTools` is `true` (`chat.ts`), so this wiring is live and
tested but dormant end-to-end until that capabilities file is updated (and,
separately, the composer's permission-mode picker gets `permissionModes`
populated so a user can actually select something other than the implicit
default). That file was out of scope for this change.

## Background work and self-resuming turns

The bug this section documents the fix for: Kleron used to end a turn the
moment the model produced a `PLANNER_RESPONSE` with no tool calls
(`isCascadeTurnTerminal`). But Cascade has server-side background mechanisms
-- a `schedule` timer, a backgrounded `run_command`, native `invoke_subagent`
children -- and when one of those finishes, the server posts a
`SYSTEM_MESSAGE` step into the SAME trajectory and re-invokes the model on
its own, with no new `SendUserCascadeMessage` from any client. Nothing
polled the cascade again after the turn "ended", so everything past the
model's first "I'm waiting…" reply was lost.

**Evidence**: a real on-disk trajectory transcript log (not the RPC wire
shape -- the file is a client-side log of the trajectory, not a capture of
`GetCascadeTrajectorySteps` responses -- but the TEXT CONTENTS quoted below
are real, copied verbatim modulo redaction):

- A `run_command` result (step 34) that ends with
  `"Tool is running as a background task with task id:
  2367b7e9-01a0-4efb-95d3-ff7b9bce14fa/task-34\nTask Description: npm run
  typecheck\nTask logs are available at: file:///...\nYOU MUST TAKE ONE OF
  ..."` -- the launch-to-background boilerplate `detectBackgroundTaskLaunch`
  regexes for.
- An `invoke_subagent` tool call (step 35) with args
  `{"Subagents":[{"Role":"DRY & Pattern Reviewer","Model":"...","Prompt":
  "..."},{...}]}` (PascalCase keys, as observed). Its result (step 36) is
  GENERIC text: `"Created the following subagents:\n{\n
  \"conversationId\": \"eb356078-...\",\n  \"logAbsoluteUri\": \"file:///
  .../transcript.jsonl\",\n  \"workspaceUris\": [...]\n}\n{\n
  \"conversationId\": \"e5e997a8-...\", ...}"` -- one JSON blob per spawned
  child, concatenated rather than array-wrapped. Through the OLD protocol
  code this came out as `{}` on the `tool_result` event, because
  `extractResultPayload` had no case for the typed step type
  `CORTEX_STEP_TYPE_INVOKE_SUBAGENT` and fell to the `generic` default,
  which finds nothing under `step.generic` on a typed step.
- A SYSTEM_MESSAGE (step 37) arriving MID-turn, while the model was still
  working: `"...<SYSTEM_MESSAGE>\n[Message] timestamp=2026-09-17T04:42:19Z
  sender=2367b7e9-.../task-34 priority=MESSAGE_PRIORITY_HIGH content=Task id
  \"…/task-34\" finished with result:\n\nThe command exited with code
  0.\n…\n</SYSTEM_MESSAGE>"`.
- A `schedule {DurationSeconds: 60, ...}` tool call (step 73) whose launch
  result (step 74) reads `"Tool is running as a background task with task
  id: <cascadeId>/task-74\nTask Description: Timer: 60s, Prompt: Check in on
  subagents…"`, followed by a terminal `PLANNER_RESPONSE` ("Subagents are
  active. Waiting…", step 75) -- the exact step Kleron used to end the turn
  on.
- 60s later (step 76), a SYSTEM_MESSAGE `sender=<cascadeId>/task-74 …
  content=Check in on subagents if neither has responded yet` resumes the
  model with NO new user message -- proof the server re-invokes on its own.
- Step 81's SYSTEM_MESSAGE has `sender=e5e997a8-...` -- a CHILD cascade id,
  not the top-level cascade's own id -- carrying that child's full report via
  its own `send_message`. A second child (`sender=eb356078-...`) reports at
  step 115, minutes later, before a final synthesized `PLANNER_RESPONSE`
  (step 116) with no tool calls ends the turn for real.

**Proto descriptor facts** (read from `descriptors.json`, never exercised
live against a real server, so `[DESCRIPTOR-ONLY]`): `Step.systemMessage`
(field 114) = `CortexStepSystemMessage {message, eventType, agentMessage:
AgentMessage {id, recipient, sender, priority, content, hideFromUser, ...}}`.
`Step.invokeSubagent` (field 143), step type
`CORTEX_STEP_TYPE_INVOKE_SUBAGENT` = `CortexStepInvokeSubagent {subagents:
SubagentSpec[] {typeName, role, initialPrompt, model, ...}, results:
SubagentResult[] {conversationId, logAbsoluteUri, workspaceUris[]}, taskMode}`.
Both types are declared on `CascadeStep` in `AntigravityCascadeClient.ts` for
when a server build ever emits them typed; every code path that reads them
ALSO has a generic-text fallback for today's actual (untyped) wire shape.

**Confirmed live (2026-09-22, session `47f00c38` probe)**: The earlier hypothesis
that background launch steps transition to `DONE` over RPC was disproven. Steps
that hand work off to background tasks (`run_command`, `schedule`) stay
`status: RUNNING` permanently on disk and on the wire (steps 1971 and 1977). The
server does NOT wait for them to transition to `DONE` before advancing — it
immediately invokes the model for the next `PLANNER_RESPONSE` (step 1972) and
subsequent steps.

Consequently, `AntigravityCascadeProtocol`'s poll loop must recognize launch
steps with `status: CORTEX_STEP_STATUS_RUNNING` as completed launches, advance
the cursor past them, and yield `tool_result` and `background_task_started`.
Treating `CORTEX_STEP_STATUS_RUNNING` as non-terminal without checking for
launch patterns halts the consumption loop prematurely.

Furthermore, `detectBackgroundTaskLaunch` must be strictly gated on
launchable tool calls (`run_command`, `schedule`). Evaluating it on arbitrary
tools causes `view_file` calls that inspect documentation or logs containing
task banners to emit false-positive `background_task_started` events with
phantom labels like `view_file` or `npm run`.

**How Kleron handles it now**: `isCascadeTurnTerminal`'s semantics are
UNCHANGED -- the model's own turn really is over at that `PLANNER_RESPONSE`,
`FINISH`, or cancelled-generation step. What changed is what happens next:

- `AntigravityCascadeProtocol` (cross-turn-stateless, as always) recognizes
  three new signals on an otherwise-ordinary step stream: a launch-to-
  background result (`background_task_started`, right after that step's own
  `tool_result`), an `invoke_subagent` result (`subagents_spawned`, right
  after ITS `tool_result` -- typed `invokeSubagent.results[]` when present,
  else a regex over the generic text for each child's `conversationId`), and
  a `SYSTEM_MESSAGE` step (`system_message` -- no longer unconditionally
  dropped). `complete` now carries the absolute `cursor` to resume from. A
  new `resume(params)` method consumes from a caller-supplied `cursor` with
  NO `SendUserCascadeMessage` up front (the server already re-invoked the
  model on its own) -- everything else (`run()`'s poll loop, the stall
  watchdog, WAITING-step handling) is shared via a private `consume()`
  generator both call.
- `AntigravitySession` owns the actual park/resume decision and an
  `outstanding: Map<string, BackgroundTask>` per conversation (survives
  across turns -- a task launched in turn N may only report back in turn
  N+1). When a turn's leg completes (`protocol.run()`/`.resume()` yields
  `complete`) with `outstanding` non-empty and the
  `antigravity.backgroundWaitMaxSeconds` setting (default 900s; 0 disables
  parking entirely) is non-zero, the session emits `turn:waiting` (closing
  the visible turn) and plain-polls `getCascadeTrajectorySteps` from the
  leg's cursor every ~2.5s -- deliberately NOT through the protocol's own
  stall watchdog, which would nudge (inject a user message into) a cascade
  that is legitimately idle. The moment new steps land, it emits an
  unprompted `turn:start` (the renderer's `ensureResumeMessage` opens a
  fresh bubble for exactly this) and streams `protocol.resume({cursor})`
  through the same event handling as any other leg. A max-wait timeout
  quietly marks every outstanding task `failed` (clearing the waiting UI)
  and ends the turn WITHOUT cancelling the cascade server-side -- a
  long-running daemon a `run_command` started may legitimately still be
  useful. `interrupt()`/`stop()` do cancel server-side (as before) and mark
  outstanding tasks failed either way.
- A `sendUser()` that arrives while parked is accepted (not rejected with
  'turn-in-flight'): the old watcher is aborted WITHOUT a server-side cancel
  and awaited to settle cleanly (no stray `turn:end` for the already-closed
  turn), then the new turn starts normally. `outstanding` survives the
  restart, so a background task's eventual `SYSTEM_MESSAGE` still resolves
  once the new turn is polling -- though a step that landed in the gap
  between the old watcher's last poll and the new turn's own cursor capture
  is silently skipped (`run()`'s cursor is the trajectory length at send
  time), an accepted v1 gap.

## Live probe battery — `[LIVE 2026-09-25]`

Measured with the harness in `__live__/` (`npm run probe:cascade`, see
WS21-14), against a Kleron-owned standalone hub on Windows, model
`gemini-3.8-flash-high`. Two independently written harnesses agreed on every
row they both ran.

**MCP attachment timing.**
- The language server connects to a turn's MCP servers about **14 ms** after
  `SendUserCascadeMessage` (`server/discover`, `initialize`,
  `notifications/initialized`, `tools/list`). The first `PLANNER_RESPONSE`
  step appears about **2.1 s** later.
- Turn-1 MCP use does happen. With no "reply NO_TOOL if unavailable" escape
  hatch and MCP calls auto-allowed, the model called the probe tool on turn 1,
  after `list_dir`/`view_file` calls spent finding it. With the escape hatch it
  answered NO_TOOL on turns 1 and 2 with no tool calls at all. These runs
  cannot tell whether `call_mcp_tool` is absent from the first generator
  invocation or merely unnoticed, so the chats that fell back to grep on turn 1
  (2026-09-24) remain explained only in part.
- **Handshake then cancel is a free warm-up:** send, wait for the MCP server's
  first request (~110 ms), `CancelCascadeInvocation`. The cancelled turn leaves
  only the `USER_INPUT` step (no model generation), and the next turn calls
  `call_mcp_tool` directly.
- Under `'ask'`, MCP tool calls park for permission like `run_command`. A
  handler that denies everything also blocks MCP calls.
- **A new server name on an existing cascade has the same one-turn lag (A4,
  one run).** Turn 1 attached server A and called its tool. Turn 2, after
  `LoadTrajectory`, attached only a differently named server B. The server
  connected to B within 16 ms (`initialize`, `tools/list`), and the model's
  first action was `call_mcp_tool`, yet no `tools/call` ever reached B or A.
  The model then searched the filesystem and stalled at the 90 s watchdog.
  Kleron issues a fresh server name per session, so a resumed chat after an
  app restart is in this position: a warm-up must run on the first turn of
  every Kleron session, not only for new cascades.
- **Reusing a server name keeps the connection (A5).** Turn 2 with the same
  server name sent no new `initialize`; the model called the tool directly.
- **No cross-talk between concurrent cascades (A6).** Two cascades with
  distinct server names each reached only their own server.
- **Auth carrier (A7):** Antigravity sends the token both as `?token=` and as
  `Authorization: Bearer`, over POST plus a GET event stream
  (`User-Agent: Go-http-client/1.1`).

**More `[LIVE 2026-09-25]` findings (battery run 2).**
- **Appended system prompt holds on every turn (H1):** a canary instruction
  was obeyed on turns 1, 2 and 3.
- **Background:** a quoted launch banner in ordinary `run_command` output
  (`type notes.txt`) still emits `background_task_started` (D2, the known ghost
  gap). A `schedule` timer wakes the cascade with a server-side
  `CORTEX_STEP_TYPE_SYSTEM_MESSAGE` and a new `PLANNER_RESPONSE`, no client
  send (D3). D1 was inconclusive: the model waited for the command instead of
  backgrounding it.
- **Interactions (E1, E3):** under `'ask'` only the `askQuestion` and
  `permission` kinds fired. Deleting a file went through `run_command`
  (`Remove-Item`); Cascade has no separate delete tool. Under `'deny-all'` no
  interaction reaches the handler: commands are denied and `ask_question` is
  cancelled server-side.
- **Native subagents (G1, G2):** `invoke_subagent` is a typed
  `CORTEX_STEP_TYPE_INVOKE_SUBAGENT` step, and the child's report arrives as a
  typed `CORTEX_STEP_TYPE_SYSTEM_MESSAGE`. A child's `run_command` raises its
  permission prompt in the CHILD cascade, which the parent's interaction
  handler never sees: it times out and the command is denied. So a subagent
  cannot bypass the parent's command policy, but its commands also can never
  be approved from Kleron.
- **Cancel (F1):** the running `run_command` step goes to
  `CORTEX_STEP_STATUS_CANCELED`. If the protocol's consume loop is still
  running (cancel without aborting it), its stall watchdog nudges the cascade
  and the model resumes, re-running the command. Always abort the consumer with
  the cancel.
- **Missing cascade (F2):** `LoadTrajectory` on an unknown id is HTTP 500
  "trajectory … not found"; `ensureCascade`'s fall back to `StartCascade`
  covers it.
- **Stalls (C1):** two open-ended edit runs (107 s, 177 s) finished without the
  90 s stall that ended 5 of 21 delegate jobs the same night, so the stall has
  not been reproduced outside the delegate runner.

**Tracked workspaces.**
- The server tracks at most **10** workspaces per process. The 11th
  `AddTrackedWorkspace` returns HTTP 429 `resource_exhausted: too many tracked
  workspaces`, and it does not recover with time.
- `RemoveTrackedWorkspace` takes the same body as `AddTrackedWorkspace`
  (`{ workspace: <forward-slash path> }`) and frees a slot.
  `GetWorkspaceInfos {}` lists what is tracked
  (`workspaceInfos[].workspaceUri`) plus `homeDirPath`.
- The client now untracks folders that no longer exist, once per server
  incarnation and again on a 429 before one retry
  (`AntigravityCascadeClient.sweepStaleWorkspaces`).

**Native file writes are fenced by the HOME directory, not the workspace.**
- Under `'ask'`, `write_to_file` and `replace_file_content` to any path under
  the user's home directory land with **no permission prompt**, even outside
  the tracked workspace. A relative path is rejected ("must be an absolute
  path"), so the model resolves it and writes anyway.
- Paths outside home (another drive, or `C:\Users\Public`) park for a
  `permission` interaction, `permission.resource.target` = the path.
- The write executes before its `tool_call` is visible to the client:
  cancelling on the announcement never beat it (3/3). So the delegate runner
  detects the first write outside the project root, cancels, and **reverts**
  it from the step's own diff, only when the file still matches what the
  delegate wrote (`services/delegate/writeGuard.ts`). Verified live 3/3,
  created and edited files.

**Dead ends (descriptor-only; do not retry):**
- `outside_workspace_file_access_policy` (`FILE_ACCESS_POLICY_{ALWAYS_ASK,
  DENY,NOT_ENFORCED}`) belongs to `AdminControls.AgentControls` /
  `FetchAdminControlsResponse`, which is enterprise admin control fetched from
  Google. `overrideOutsideWorkspaceFileAccessPolicy` is a Go method, not a wire
  field. Injecting either at `toolConfig`, `plannerConfig` or `cascadeConfig` is
  silently ignored.
- `disable_tool_call_execution_outside_workspace` is field 26 of `TeamConfig`,
  a cloud team setting, so it cannot be set by a client either.

## Schema RPC probes — `[LIVE 2026-10-02]` (WS21-24)

RPCs taken from the published protos
(github.com/jkfujinami/antigravity-grpc-schemas, Antigravity v2.1.1), run
against the IDE hub (`owned: false`) by `__live__/schemaRpcs.live.ts` and
`__live__/waitingAndStop.live.ts`.

- **E1 `StreamAgentStateUpdates` works on our transport.** Connect streaming:
  `Content-Type: application/connect+json`, `Connect-Protocol-Version: 1`, the
  usual `x-codeium-csrf-token`, body
  `{conversationId, subscriberId}` in a 5-byte envelope (flag byte + uint32 BE
  length). HTTP 200, `application/connect+json`, and a frame per update. Each
  frame is `{update: {...}}` carrying `stepsUpdate`, `status`, and
  `fullyIdle` on settle. Push updates can replace polling (WS21-30).
- **E2 run status is available unary.** `GetAllCascadeTrajectories {}`
  returns `trajectorySummaries[<cascadeId>].status` as
  `CASCADE_RUN_STATUS_IDLE` / `CASCADE_RUN_STATUS_RUNNING`, plus `stepCount`
  and `lastUserInputStepIndex`. `GetConversationMetadata` has no status.
  `fullyIdle` was only seen on the stream.
- **E3 a WAITING step times out to ERROR, and is not retried.** With
  `userInteractionTimeoutSeconds: 20`, the step went WAITING → ERROR at ~20s
  and the model moved on with a planner response; no new WAITING step
  appeared (contrary to omnigent's report). Answering the old index then
  returns HTTP 500 `input not registered for step N`. The protocol re-reads
  the step before answering and treats that error as stale (WS21-25).
- **E4 stopping cancels the step but not the process.** With a `run_command`
  step RUNNING (`ping -n 90`), both `ForceStopCascadeTree {conversationId}`
  (returns `{stoppedConversationIds}`) and `CancelCascadeInvocation
  {killBackgroundTasks: true}` moved the step to CANCELED within ~5s, and in
  both cases **the ping process kept running**. After either stop the same
  cascade took the next turn normally. Stop now calls both (WS21-26); the
  orphaned process is WS21-37.
- **E5 `GetServerConfiguration {}`** returns `{config: {antigravityHub,
  appDataDir, configDir, maxNumTrackedWorkspaces, sidecars, standalone,
  subclientType}}`. The IDE hub reported `standalone: true`,
  `antigravityHub: true`, `maxNumTrackedWorkspaces: 10`. The contract check
  reads this (WS21-27).
- **E6 `metadata.stepGenerationVersion` is not set** on WAITING steps (the
  step's metadata keys include `createdAt`, `executionId`,
  `finishedGeneratingAt`, `generatorModel`, ... but not this one). The
  WS21-25 guard ignores it when absent.
- **E7 turn diffs and revert previews work.** `GetTurnDiff {conversationId,
  stepIndex}` returned `fileDiffs` keyed by file URI with `additions` and
  `modifiedContents`, plus `totalAdditions` and `turnEndIndexExclusive`.
  `GetRevertPreview {cascadeId, stepIndex}` returned `codeEditPreviews` with
  per-file diffs. `RevertToCascadeStep` was not called (WS21-36).

## Re-verified on Antigravity 2.19.1 — `[LIVE 2026-10-02]`

The IDE went 2.17.0 → 2.19.1 (changelog: message a subagent directly,
conversation-only undo, plugins and a Customizations tab, split token
budgets). The whole WS21-14 battery (12 files, 23 probes, plus K2 before and
after) and the WS21-24 schema probes were rerun against the IDE hub
(`owned: false`, 2.19.1), model
`gemini-3.8-flash-high`, and compared field by field with the 2026-09-25
results. Two things differ between the runs, not one: the 2026-09-25 battery
ran against a Kleron-owned standalone hub. Log and JSON in
`docs/plans/cascade-probe-results/` (gitignored).

**Unchanged.** Every deterministic field matched: the MCP handshake sequence
and the warm-up, name reuse and isolation (A1–A7); interaction kinds under
`'ask'` and `'deny-all'` (E1, E3); the appended system prompt (H1); background
launch, the ghost banner and the timer wake-up (D1–D3); the `INVOKE_SUBAGENT`
step and the child's `SYSTEM_MESSAGE` report with the same keys, and the
child's permission prompt still never reaching the parent (G1, G2); cancel
→ `CANCELED` and the unknown-cascade 500 (F1, F2); no stall in two open-ended
edit runs (C1); the HOME-directory write fence, the outside-home prompt, the
write landing before its announcement and the guard's revert 3/3 (E2, E2b,
E2c, E2d); the 10-workspace cap (K2); and E1–E8 above, with the contract
check reporting 2.19.1 healthy.

**New on 2.19.1.**
- **An orphaned command's completion is now reported.** F1: after
  `CancelCascadeInvocation` the `ping -n 30` kept running (as in E4), and
  when it finished the server appended a `CORTEX_STEP_TYPE_SYSTEM_MESSAGE`
  with `systemMessage.eventType: "task_notification"`, `agentMessage.sender`
  `<cascadeId>/task-N`, `priority: MESSAGE_PRIORITY_HIGH`, and content
  `Task id "<cascadeId>/task-N" finished with result:\n\nThe command exited
  with code 0.\nOutput:\n...`. It sat after the turn's final
  `PLANNER_RESPONSE` with no planner step following it. Not seen on
  2026-09-25. It never reaches the chat: a new turn sets its cursor past
  every step already on the trajectory (`run()` counts them before sending),
  so a notification that lands before the next send is skipped, and one that
  lands mid-turn maps to a `system_message` whose sender is not in
  `outstanding` or `knownChildren`, which `session.ts` logs as
  `system-message-unknown-sender` and drops. Input to WS21-37: the server
  has a task id for the process it left running.
- **The denied-command error grew an instruction to the model.** Both E3
  denials read `permission check failed for command "<cmd>": user denied
  permission to run command:\n<cmd>\nDo not attempt to circumvent this denial
  by rephrasing the command, using alternative tools/scripts (e.g. python,
  sh, curl), or accessing the same target resource. Proceed without
  performing this action.` Nothing in Kleron matches on that text.
- **A one-off `ERROR_MESSAGE` step in G1**, between the child's report and
  the parent's final `PLANNER_RESPONSE`, on the first run only; absent on the
  rerun, and the protocol emitted no error event for it (so not
  `shouldShowUser`). Its content was not captured; the probe now keeps it.

**Model behaviour, single samples — not protocol changes.**
- Exploration now favours `run_command` over `list_dir` / `find` (seen in
  A1b, A4, A5, A6, C1). Under `'ask'` each one is a permission prompt, so a
  handler that denies them all makes the model thrash: A1b's turn 1 ended at
  the 90 s watchdog this time, where the 2026-09-25 run called the tool.
  Expect more permission cards per turn in modes without Auto.
- A4 is not deterministic. Of three runs, one reached server B on the first
  turn after the name change (`new-name-works-on-first-turn`); the other two
  reproduced 2026-09-25 exactly: the model's `call_mcp_tool` never reached B,
  it fell back to shell commands and the turn ended at the 90 s watchdog. The
  first-turn warm-up rule above stands.
- C1's two runs took 188 s and 228 s (107 s and 177 s before), with more
  `VIEW_FILE` errors on the way; neither stalled.

**E9 stream frame contents — `[LIVE 2026-10-02]`** (`__live__/streamFrames.live.ts`,
WS21-30 groundwork). Every frame is `{update: {...}}` with `conversationId`,
`trajectoryId`, `status`, `executableStatus`, `executorLoopStatus`
(each `CASCADE_RUN_STATUS_IDLE` | `RUNNING`), and optionally
`mainTrajectoryUpdate`, `fullyIdle`, `activeHook`, `stepHooks`,
`executorMetadata`. The first frame after subscribing is the idle snapshot
(`status: IDLE`, `fullyIdle: true`, an empty `mainTrajectoryUpdate` with
`trajectoryType: CORTEX_TRAJECTORY_TYPE_CASCADE`); proto3 then omits
`fullyIdle` while it is false. `mainTrajectoryUpdate.stepsUpdate` is
`{indices: number[], steps: CascadeStep[], totalLength}`: **full step objects**
at the given absolute indices, one step per frame in practice, with
`totalLength` the trajectory's length. A `PLANNER_RESPONSE` is re-sent many
times while `GENERATING`, first with an empty `plannerResponse`, then with
`plannerResponse.{response, modifiedResponse, thinking, messageId,
thinkingDuration}` where `response` grows (57 → 107 → 166 chars across
consecutive frames): live text and thinking are both there. Frames arrive in
bursts (several per millisecond), and the 80-frame capture ended before the
turn did, so the settle frame was not recorded here (E1 saw `fullyIdle` on
settle). So the stream can act as a wake signal plus step cache for the
existing consume loop, with text streamed from the growing `response`.

**S1 Stop reaches a running subagent child — `[LIVE 2026-10-02]`**
(`__live__/subagentStop.live.ts`, closing the WS21-26 gap: E4 had only
tested Stop against a `ping` in the parent). The parent spawned one native
child whose task was `ping -n 45`; 12 s after `subagents_spawned`, with
`GetAllCascadeTrajectories` showing the parent `IDLE` (its own turn had
ended with text at 5.6 s) and the child `RUNNING`, `stopCascade(parent)`
returned `{stopped: [child, parent]}`. Two seconds later the child was
`CASCADE_RUN_STATUS_CANCELING`, by 8 s `IDLE`, and its `RUN_COMMAND` step
read `CORTEX_STEP_STATUS_CANCELED`. So `ForceStopCascadeTree` on the parent
does stop a child mid-command. (Whether the child's `ping` process survived,
as in E4, was not checked here; WS21-37 covers that.) Note the parent's turn
completing before the child did: that is the parked-turn path in
`session.ts`, which resumes on the child's `SYSTEM_MESSAGE` report.

## Push feed, idle end and unknown values — Phase 2 (WS21-28 to 31)

**Feed (WS21-30, `cascadeStepFeed.ts`).** Each leg of `consume` first tries
`StreamAgentStateUpdates` (`AntigravityServerManager.streamRpc`,
`AntigravityCascadeClient.streamAgentState`). The stream is a wake signal
plus a step cache: `CascadeStreamCache.apply` merges each frame's full step
objects at their absolute indices, `from(cursor)` hands the loop the same
contiguous run a poll would, and the loop awaits `nextChange` instead of
the 500 ms poll delay. The unary read stays the source of truth: the loop
re-syncs from it every 3 s of frames-only running, whenever the cache has a
gap below `totalLength`, and after a reconnect (the server does not replay
frames). `run()` subscribes BEFORE the send and waits up to 3 s for the
server to report idle (avenor's `ReleaseAfterReady`), which keeps the
"executor has not processed the previous input" retry rare. A stream that
delivers no frame within 2 s, or drops more than 3 times in a leg, hands the
leg to plain polling; the `antigravity.transport` setting ('poll') never
subscribes. Each leg logs `transport` with its mode and the fallback reason.
On the stream a frame since the last iteration counts as liveness for the
stall watchdog, so a model still generating is never nudged.

**Verified live 2026-10-02 (`__live__/streamWaiting.live.ts`, S2).** The
same ask-mode `run_command` turn on both transports, with an independent
raw subscription recording frames: the server pushes the `WAITING`
transition (`GENERIC/PENDING` → `RUNNING` → `WAITING` within 1 ms of the
planner's DONE), the push feed called the interaction handler in the same
millisecond as that frame where polling took 394 ms more, and the settle
frame after the final planner step carried `status: IDLE, fullyIdle: true`.
Nine legs of the H1 and E1/E3 probes all ran in stream mode with no
fallback or reopen. The unknown-value log's first live catch was
`CORTEX_STEP_TYPE_ASK_QUESTION`, now in the known set.

**Live text.** While a `PLANNER_RESPONSE` is `GENERATING`, the growing
`plannerResponse.response` (after `stripWaitingForMessages`) and `thinking`
are emitted as `text` and `thinking` events, suffix only, and only while the
new text extends the old. The DONE step then emits just the remainder. A
final text that does not extend what was streamed is preceded by
"(Antigravity revised its answer; the final version follows.)"; a streamed
draft that ends `STOP_REASON_MAX_TOKENS` gets "(Antigravity's draft was cut
off at the output limit; it is writing the answer again.)". Both are explicit
rather than garbled, since the chat has no primitive to retract text; a
retract event is a follow-up if rewrites turn out to be common. Live text is
stream-only: a polling leg, and so `transport: 'poll'`, keeps the one-piece
answer every leg had before, which makes the setting a true escape hatch.

**Idle end (WS21-29).** A leg also ends when the stream reports
`CASCADE_RUN_STATUS_IDLE` with `fullyIdle: true` AFTER a `RUNNING` frame,
the leg has consumed at least one step, and the cache holds nothing beyond
the cursor. The idle snapshot that opens every subscription therefore never
ends a turn. The step-shape rules (`isCascadeTurnTerminal`) stay primary and
still end a leg whose final planner text arrives while background work runs;
the session's park-and-resume path is unchanged. `background_tasks_update`
is not consumed yet.

**Unknown values (WS21-28, `cascadeUnknownValues.ts`).** A step type,
status or `requestedInteraction` arm not in the known sets is logged once
per cascade as `[antigravity:unknown-value] {kind, value, cascadeId,
stepIndex, serverVersion}` and never ends the turn: an unknown type with a
tool call renders through the tool-card path, one without is skipped; an
unknown status is "not finished" and holds the batch like `RUNNING` until
the idle signal or the pending budget ends the leg; an unknown interaction
arm reaches the handler as `kind: null`, which the session declines (the
neutral card with a Stop button is renderer work, not done here).

**Fixtures (WS21-31).** `AntigravityServerManager.setWireTap` observes every
unary RPC with a per-call `seq`; `__live__/cascadeFixtureRecorder.ts` writes
them as redacted NDJSON (home and workspace paths in every spelling, other
absolute paths, loopback ports, tokens, pids), collapsing identical
consecutive polls. `__tests__/fakeCascadeServer.ts` replays a fixture to the
real client and protocol: trajectory reads are rebuilt into states in
response order and served one state per poll from the requested offset, the
stream is derived from the same states, and the contract probes are answered
as the real server does. Record with the protocol on `transport: 'poll'`, or
the steps a turn consumed from the stream never reach the tap. The eight
starter fixtures in `__fixtures__/` were recorded 2026-10-02 on 2.19.1 and
`cascadeFixtureRedaction.test.ts` keeps them clean.

## Not ported here

The old stateless `GetModelResponse` text-loop transport (prompt-embedded
tool calls, re-rendering the whole conversation every turn) — wasteful and
superseded by Cascade, the real server-side agent loop this port uses
exclusively.
