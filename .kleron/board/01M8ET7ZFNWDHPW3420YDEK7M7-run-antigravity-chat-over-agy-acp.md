---
taskId: 01M8ET7ZFNWDHPW3420YDEK7M7
title: Run Antigravity chat over agy acp
status: in-review
priority: high
labels:
  - antigravity
  - acp
workstream: WS40
workstreamId: WS40-5
dependsOn:
  - 01M8ET7NJMDKYQBKGDA4S85VD6
order: 4
created: '2026-11-27T15:33:36.371Z'
updated: '2026-11-27T20:43:59.874Z'
---
## Why

This is the compliant transport for Antigravity chat: Kleron spawns Google's unmodified `agy acp` and acts as an ACP client, and Google's binary owns sign-in. Going ACP only (decided 2026-11-27), it's Kleron's single Google transport, for both subscription and API key users. See `docs/provider-terms-audit.md` §2.5 and the probe findings in [[spike-agy-acp-probe]].

## Approach

Reuse the Kiro ACP pattern (`src/main/adapters/kiro/KiroAcpSession.ts`, `kiroProcess.ts`): one session behind `AgentSessionService`, one process per conversation, ACP updates normalized into existing StreamEvents at the adapter edge, and the conversation-scoped Kleron MCP endpoint in `mcpServers` (confirmed working). Lift the generic ACP-client plumbing into a shared module that this card, the ACP delegate runner card and Kiro all use. Kiro-specific parts (`_meta.kiro`, engine flags) stay in the Kiro adapter.

## Scope

- **Sign-in choice** in settings: Google sign-in (subscription; `agy` owns it, so Kleron never touches a token), Gemini API key (a secret setting through `SecretsService`, passed as `GEMINI_API_KEY` plus `authenticate gemini-api-key`), or Vertex (`agent-platform`). Show which plan a session is on from `_meta.antigravity.tier`.
- Models, modes and effort come from the live session's `configOptions`; nothing is hard-coded. The two sign-ins return different model lists.
- If `agy` isn't installed or isn't signed in, show a clear prompt (install `agy`, or run `agy` / `agy acp --login`).
- Map the in-band `⚠ agent executor error:` message chunk to a real error with a remedy instead of rendering it as the reply.
- Strip `agy`'s `Created At:` / `Completed At:` lines from tool results.
- Never pass `--override_user_agent_name`.
- The settings opt-in from the stopgap card covers this transport too, with the copy narrowed to the remaining risk (subscription chat isn't blessed in Google's published docs).
- Provide a way to switch from the Cascade transport and back, so the Cascade adapter can be deleted afterwards without a gap.

Delegates are out of scope here: they're the ACP delegate runner card, which is API key or Vertex only.
