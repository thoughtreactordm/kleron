---
taskId: 01M887Q4K5WJE498CB4PM9ZNR4
title: 'Harden the Kleron MCP bridge token: argv, temp file mode, Host check'
status: in-review
priority: medium
labels:
  - security
  - mcp
workstream: WS38
workstreamId: WS38-4
order: 132
created: '2026-11-25T02:14:23.587Z'
updated: '2026-11-25T03:16:48.557Z'
---
## Problem

The MCP bridge (`src/main/services/KleronMcpService.ts`) binds to 127.0.0.1 with a 122-bit UUID path token. That's sound, but the token leaks more than it needs to, and there's no defence in depth:

- **Temp file:** `<userData>/mcp/kleron-<token>.json` is written with default mode, so 0644 (`:222-226`). It's removed on revoke but not after a crash. I didn't confirm whether there's a startup sweep.
- **Argv:** the URL with the token goes on the command line. Codex gets `-c mcp_servers.kleron.url=…` (`src/shared/adapters/codex.ts:32`) and Claude gets inline `--mcp-config` JSON (`src/shared/adapters/claude.ts:31-35`), so any local user can read it via `/proc/<pid>/cmdline`. Antigravity also gets `?token=` (`cascadeMcpConfig.ts:59-69`).
- **Request checks:** `handleHttpRequest` (`:386-468`) never checks `Host` or `Origin`. A web page can't guess the token, but a Host check is a cheap guard against DNS rebinding.
- **Auth header:** a missing `Authorization` header is accepted (`:418-423`).

## Scope

- Write the config file with mode 0600, and sweep `<userData>/mcp/kleron-*.json` at startup.
- Prefer the config-file path over inline JSON for Claude. For Codex, check whether the bearer can come from env (`KLERON_MCP_TOKEN` already exists) with a token-free URL.
- Reject requests whose `Host` isn't `127.0.0.1:<port>` or `localhost:<port>`, and any request that carries an `Origin` header.
- Leave the path-token scheme alone unless every brand supports header auth.

## Acceptance

- Claude, Codex, Cursor, Kiro and Antigravity all still reach Kleron tools.
- A request with `Host: evil.example` or any `Origin` gets 403.
- No `kleron-*.json` survives a restart.
