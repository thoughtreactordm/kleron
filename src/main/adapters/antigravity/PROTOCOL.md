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
catalog's `gemini-3-flash-agent` — this port's `DEFAULT_GEMINI_MODEL_KEY` —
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

## Not ported here

The old stateless `GetModelResponse` text-loop transport (prompt-embedded
tool calls, re-rendering the whole conversation every turn) — wasteful and
superseded by Cascade, the real server-side agent loop this port uses
exclusively.
