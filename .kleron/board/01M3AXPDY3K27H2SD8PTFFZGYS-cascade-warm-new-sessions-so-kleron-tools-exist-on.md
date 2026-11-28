---
taskId: 01M3AXPDY3K27H2SD8PTFFZGYS
title: 'cascade: warm new sessions so Kleron tools exist on turn 1'
status: done
priority: high
labels:
  - antigravity
  - cascade
  - mcp
  - bug
workstream: WS21
workstreamId: WS21-15
dependsOn:
  - 01M3AXP0W0YRYSBTRRK5P4WRM1
effort: medium
order: 42
created: '2026-09-24T23:58:28.791Z'
updated: '2026-11-27T15:50:44.573Z'
---
**Kleron's MCP tools are missing on the first turn of every new cascade, on every model.**

Kleron attaches its MCP server per turn (`customizationDiscoveryConfig.mcp.servers`, `AntigravityCascadeClient.ts:451`). Antigravity only adds `call_mcp_tool` to the model's tool list on the **next** turn, and the original probe recorded exactly that at `cascadeMcpConfig.ts:11-15`.

The first message of a chat is usually the high-intent one ("delegate WS21"). A model that can't see Kleron's tools on that turn silently falls back to grep or to native `invoke_subagent`. That swap bypasses the delegate command policy, job tracking and the route log.

## Evidence (2026-09-24)

| Case | Cascade | Kleron tools? |
|---|---|---|
| Flash at 22:09 | resumed | yes |
| Pro at 22:22 | new | no ("unknown tool") |
| Pro at 23:27 | new | no ("not bound") |
| New Flash chat, turn 1 | new | no (its self-check listed no `call_mcp_tool`; the user's global `gemini-api-docs` server *was* attached) |
| New Pro chat, turn 1 → 2 | new | no → **yes** |

Every Pro failure happened to fall on a first turn, which made it look model-specific at first. It isn't.

The session starts about 1s *after* the user's first send (23:36:41.3 message → 23:36:42.3 start). "Warm it while the user types" is therefore not possible with today's lifecycle.

## Work

Blocked on the live battery card for three measurements: A2/A3 (does the handshake land before generation), A4 (resumed cascade with a new server name) and B1/B2 (warm-up cost and history effect).

- In `session.ts` `driveTurn`, on the first turn of each Kleron session, send a hidden warm-up carrying `commonTurnParams` (same `mcpEndpoints` + system prompt). The trigger is set by A4:
  - new cascades only, or
  - every session, since each session registers a new `kleron-xxxxxxxx` server name.
- If A2/A3 show the handshake lands before generation, the warm-up is send → wait for handshake → `cancelInvocation`, at near-zero cost. Otherwise use a bounded turn: `maxGeneratorInvocations: 1` and a small `completionMaxTokens`.
- Suppress every warm-up event from the UI. Advance the cursor past the warm-up steps; the existing `cursorHint` handles the offset.
- Choose the warm-up text deliberately, per B2, because it stays in the cascade's history.
- Log `warmup-start` / `warmup-done {ms, mode}` via `slog`.
- **Prompt guard, belt and braces** (`cascadeSystemPrompt.ts`): if Kleron tools are not in your tool list, say so plainly. Never substitute `invoke_subagent`, grep or anything else for `kleron_delegate`, and never claim a substitute "does the same thing".

## Test

- **Unit:**
  - warm-up runs exactly once per session
  - it's skipped when MCP is off
  - its events never reach the renderer
  - the user turn's cursor starts after the warm-up steps
- **Live:** re-run battery row A1. Turn 1 now lists `call_mcp_tool`. Record the added first-message latency.

## Non-goals

- **Registering Kleron in Antigravity's global `mcp_config.json`.** It collides with the one-connection-per-server-name cache (`PROTOCOL.md`), and it writes into the user's IDE config.
- **Starting the session when a chat opens.** That's a lifecycle change and spends a model call per unused chat. Revisit only if warm-up latency is noticeable.

## Resolution (2026-11-27)

Landed in PR #104 (per-session MCP warm-up, `warmMcp` in `src/main/adapters/antigravity/session.ts`, tests in `__tests__/sessionWarmup.test.ts`) and PR #113 (settle wait before the first user send). Note: PR #188 also cites "WS21-15" from before the ids were renumbered; it is the unknown-model fix, not this card. Closed in the 2026-11-27 ticket hygiene pass.
