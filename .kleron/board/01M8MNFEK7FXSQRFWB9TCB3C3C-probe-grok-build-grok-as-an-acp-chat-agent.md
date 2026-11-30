---
taskId: 01M8MNFEK7FXSQRFWB9TCB3C3C
title: Probe Grok Build (`grok`) as an ACP chat agent
status: backlog
priority: medium
labels:
  - probe
  - acp
  - grok
workstream: WS11
workstreamId: WS11-11
order: 55
created: '2026-11-29T22:05:44.933Z'
updated: '2026-11-29T22:05:44.933Z'
---
Probe that decides whether Grok Build, SpaceXAI's own terminal agent (`grok`), becomes a first-class Kleron chat agent over ACP, and whether it can eventually replace Cursor's `agent` for Grok users. Use a throwaway harness only (gitignored under `.claude/`, like [[live-gate-harness]] and the WS28-1 Kiro probe). No product code. Output: a findings doc in the wiki with the locked answers.

## Why
- Cursor's `agent` is in maintenance mode as of WS11-10. Its sandbox can't be used alongside Kleron's tools: `--force` voids `--sandbox enabled`, and without `--force` print mode rejects every MCP call. It also needs a process per turn and `--plugin-dir` workarounds for MCP and hooks.
- Grok Build reportedly speaks ACP. That would put it on the shared `src/main/adapters/acp/` client Kiro (WS28) and Antigravity (WS40) already use, with permission requests answered by Kleron rather than pre-approved by a flag.
- Both CLIs now belong to SpaceX (Cursor acquisition, 2026), so this also tells us which one to bet on.

## Checks
1. **Install, version and auth.** Official installer (`x.ai/cli/install.sh`), the binary name and version, and how sign-in works: SuperGrok / X Premium+ subscription vs an API key. Does the CLI own sign-in end to end?
2. **Provider terms (required before any integration).** Read SpaceXAI's terms for Grok Build and the subscription. Is driving the unmodified `grok` binary from a third-party harness allowed on a subscription login? Record the quoted terms in `docs/provider-terms-audit.md` (the WS40 design rule: launch the vendor's own binary, never call its backend on the user's credentials, never pose as another client).
3. **ACP handshake.** How to start ACP mode (subcommand and flags), `initialize` capabilities, `session/new` and `session/load`, and whether it works with the shared `AcpChatSession` as a new profile or dialect. Drive one full turn including a tool call.
4. **MCP attachment.** Does `session/new` accept `mcpServers` (streamable HTTP) so Kleron's conversation-scoped bridge attaches without writing Grok's own config? Note which `Host` header it sends.
5. **Permissions.** Do shell, edit and MCP calls arrive as ACP `session/request_permission`? Can Kleron's gate answer them, and does a denial end the turn?
6. **Models, modes and effort.** Does it expose them through `configOptions` or session modes, or only through flags? Plan mode?
7. **Native sandbox.** Does `grok` have a sandbox? Run the two WS24-9 checks under it in a `.claude/worktrees/<id>` worktree (`git commit`, `npm install`), plus a write outside the worktree and a `~/.ssh` read (S8 in [[spec-agent-sandboxing]]).
8. **Resume and lifecycle.** Session reload after a restart, behaviour on stdin EOF and SIGTERM, and a crashed process versus an idle one (compare WS28-4).
9. **Usage.** Can token or quota usage be read from the stream for the usage HUD?
10. **Cursor parity.** What Cursor-only features would Grok users lose: Composer models, other vendors' models on a Cursor subscription?

## Done when
Every check has a recorded answer. Then decide: (a) cut a Grok Build adapter workstream on the shared ACP client, (b) keep Cursor as the only Grok route, or (c) both. Cursor's deprecation is decided after this card, not before.
