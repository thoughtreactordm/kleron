---
title: agy acp probe findings
created: '2026-11-27T16:41:21.649Z'
updated: '2026-11-27T16:41:21.649Z'
---
WS40 spike, 2026-11-27. Probe: `scripts/spike-agy-acp-probe.mjs` (modelled on the WS28-1 Kiro probe). `agy` 1.5.18 on Linux. Raw transcripts in `/tmp/agy-probe/<auth>/` (not kept). Context: `docs/provider-terms-audit.md` §2.5 and the WS40 workstream.

**Question:** can Google's official `agy acp` server cover both Kleron use cases (interactive chat and delegates) for both subscription and API key users?

**Answer, technically:** yes, for both subscriptions and API keys (on a key, edits, shell, cancel and resume weren't run; see the gap below). Nothing in the binary blocks unattended or parallel use. Whether that use is *allowed* is a terms question the probe can't settle: see the table at the end.

## Contract

- **Launch:** `agy acp --disable-telemetry`. JSON-RPC over stdio, ACP `protocolVersion: 1`. `agentInfo.name` is "Antigravity ACP Server".
- **Capabilities:** `loadSession`; `sessionCapabilities` resume, close, load, list, additionalDirectories; prompts take images and embedded context (no audio); `auth.logout`. `_meta.antigravity` advertises `tier` and `systemPrompt.append`.
- **Auth methods:** `oauth-personal` (Google sign-in), `oauth-business` (Gemini Enterprise), `gemini-api-key`, `agent-platform` (Vertex via ADC). `authenticate { methodId: "gemini-api-key" }` with `GEMINI_API_KEY` in the env switches the session to the key.
- **Which account a session uses:** `session/new` and `session/load` return `_meta.antigravity.tier`: `{ name: "Google AI Pro", id: "g1-pro-tier" }` on a subscription, absent on an API key. Use this to show the user which account they're on, and to check that a key-only session never fell back to a subscription.
- **Config:** `configOptions` exposes `model`, `thought_level` (low/medium/high/xhigh, depending on the model) and `mode`. Modes are `default`, `accept-edits`, `auto` and `plan`. `models.availableModels` lists model × thought-level ids.
- **Models differ by auth:**
  - Subscription (AI Pro): 27 ids. Gemini 4 (Neon, Carbon, Argon, Hydrogen), Gemini 3.8 Flash, three "Orchestrator" models, **Claude Opus 5.5, Claude Sonnet 5.5 and GPT-OSS 120B**. Default `gemini-4-neon-high`. This contradicts the forum report that ACP clients only get Gemini models.
  - API key: 25 ids, Gemini only (Gemini 4 family, 3.8/3.7/3.6 Flash, 3.1 Pro). No Orchestrator, Claude or GPT-OSS. Default `gemini-3.1-pro-low`.
- **Slash commands:** sent as `available_commands_update` (e.g. `/goal`, `/compact`).

## Behaviour (subscription runs)

| Scenario | Result |
|---|---|
| Plain turn | `stopReason: end_turn`, reply streamed as `agent_message_chunk`, a `session_info_update` with a generated title, and `usage_update` (`used`/`size`; the context window is 1,048,576). The prompt response carries token usage, including cached and thought tokens. Cold first turn about 24s, later turns 7–12s. |
| Tools | `agy` reads, edits and runs shell commands **itself**: it never called the client's `fs/*`, even when they were offered. `tool_call` kinds are `read`, `edit` and `execute`; a completed edit's `tool_call_update` carries a `diff` (`path`, `newText`, and `oldText` for existing files). In `default` mode only the shell command raised `session/request_permission` (`allow_once`/`reject_once`); creating a new file didn't. |
| MCP | An HTTP server in `session/new.mcpServers` attaches and is callable. Tools are named `mcp_<server>_<tool>` and need permission. The conversation-scoped Kleron endpoint can attach the way it does for Kiro (WS28-8). |
| Cancel | `session/cancel` settles the turn with `stopReason: cancelled`. |
| Resume | `session/load` in a new process replays the history (`user_message_chunk` and `agent_message_chunk`) before responding, and the session remembers earlier turns. |
| Delegate shape | 3 unattended processes in parallel with `--dangerously-skip-permissions` finished in 7–12s each, with no throttling, warning or refusal. |
| Signed out | **Couldn't produce it.** An empty `HOME` (and empty XDG dirs) still ran the turn on the subscription, so the saved sign-in is stored outside `HOME`, probably the OS keyring. Testing a signed-out state needs a real `agy` logout or a separate user. |

## API key runs

Sign-in and sessions work: `authenticate` succeeded, `tier` was absent, and the Gemini-only model list came back, so the key was used and there was no fallback to the subscription.

With credit on the key's project, turns behave like the subscription runs:

| Scenario | Result |
|---|---|
| Plain turn | `end_turn`, reply "pong", about 3s (faster than the subscription's 24s cold start). |
| MCP | The probe tool attached, asked permission and returned `ECHO:alpha`. |
| Delegate shape | 3 unattended sessions in parallel with `--dangerously-skip-permissions`, each reading a file, 7–11s each, no throttling. |

`agy` prefixes tool results with `Created At:` / `Completed At:` timestamp lines (seen on both auths), and the model may repeat them in its reply. That's cosmetic, but the adapter shouldn't treat those lines as part of the tool's output.

**Billing errors.** The first key run, before credit was added, failed every turn with `Error 402 … prepayment credits are depleted` (`RESOURCE_EXHAUSTED`). That error arrives **in-band**: an `agent_message_chunk` whose text starts `⚠ agent executor error:`, followed by `stopReason: end_turn`. There is no JSON-RPC error and no stderr output. The adapter has to recognise that prefix and turn it into a real error (`agent:error` with a remedy such as "Top up AI Studio billing") rather than show it as the agent's reply.

**Gap:** on a key, edits, shell, cancel and resume weren't run. They are very likely identical, because it's the same binary and only auth differs. Close it with `--auth=apikey tools cancel load` if the adapter card wants certainty.

## Adapter notes

- **Never pass `--override_user_agent_name`.** `agy acp` has the flag; the point of moving to ACP is honest identification.
- The Kiro ACP client (`KiroAcpSession`) fits. Most of the differences are good news: no `_meta.kiro` session settings, models and modes come from standard `configOptions`, and there are no `_kiro/*` callbacks. The shared ACP plumbing should be lifted out rather than copied.
- Kleron can't route file I/O through the client the way Kiro can (`agy` does it itself), so its own permission gating relies on `session/request_permission`, plus the mode choice.
- `--process-per-session` exists (isolated worker per session) if one long-lived process ends up serving several chats.
- Show the tier in the UI, and refuse delegate dispatch whenever `tier` is present (see below).

## What the terms allow (unchanged by the probe)

| Case | Technically | Allowed |
|---|---|---|
| Subscription chat over ACP | Works | Likely (an unverified forum reply; ask Google in writing) |
| Subscription delegates over ACP | Works, nothing blocks it | **No, as far as anyone can tell.** Kleron must enforce this itself. |
| API key chat or delegates over ACP | Works | Yes. It's Google's recommended route for third-party agents. |

So a single ACP adapter could serve every Google user. Delegates are allowed only on API key or Vertex sessions, gated on the `tier` field.
