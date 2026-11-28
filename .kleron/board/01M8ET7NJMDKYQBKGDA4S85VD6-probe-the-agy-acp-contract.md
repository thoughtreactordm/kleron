---
taskId: 01M8ET7NJMDKYQBKGDA4S85VD6
title: Probe the agy acp contract
status: in-review
priority: medium
labels:
  - antigravity
  - acp
  - probe
workstream: WS40
workstreamId: WS40-4
order: 0
created: '2026-11-27T15:33:26.225Z'
updated: '2026-11-27T16:57:36.937Z'
---
## Why

Interactive Antigravity chat should move to Google's documented ACP server, `agy acp`: Google's binary, Google's sign-in, JSON-RPC over stdio, no spoofing. Like WS28-1 did for Kiro, a live probe should lock the contract before any runtime work.

## Status (2026-11-27)

Probe `scripts/spike-agy-acp-probe.mjs` run against `agy` 1.5.18 on Linux. Findings: [[spike-agy-acp-probe]].

- [x] Handshake, `session/new` / `session/load`, `session/prompt`, `session/cancel`
- [x] Auth: four methods, including `gemini-api-key`. The key works and doesn't fall back to the subscription. `_meta.antigravity.tier` tells subscription sessions from key sessions.
- [x] Models, modes and effort through `configOptions`. The subscription gets 27 models (including Claude and GPT-OSS); the key gets 25, all Gemini.
- [x] MCP via `session/new.mcpServers` works, on both auths.
- [x] Tool events and permissions: `agy` does its own file I/O; edits come as diffs; shell and MCP tools ask permission.
- [x] Delegate shape: 3 parallel unattended sessions work on both auths, and nothing in the binary blocks them.
- [x] API key turns: plain turn, MCP and parallel delegates pass. Billing failures arrive in-band as a `⚠ agent executor error:` message chunk with `end_turn`.
- [ ] Optional: on a key, edits, shell, cancel and resume weren't run (`--auth=apikey tools cancel load`). Same binary, so very likely identical.
- [ ] Signed-out failure shape: an empty `HOME` doesn't sign `agy` out (the login is outside `HOME`). Needs a real logout or a separate user.
- [ ] Platforms: macOS and Windows install paths and runs.
- [ ] Fake ACP agent fixture: only if the adapter card needs it; the WS28 one may be reusable.
- [ ] Written question to Google naming Kleron (single-user interactive ACP on a personal plan), at https://discuss.ai.google.dev/c/antigravity/64. Record the answer.
