---
taskId: 01M887PXT18D9N7J6XT19JP9JX
title: Stop writing the MCP token URL into the user's repo for Cursor
status: in-review
priority: medium
labels:
  - security
  - credentials
  - cursor
workstream: WS38
workstreamId: WS38-3
order: 128
created: '2026-11-25T02:14:16.638Z'
updated: '2026-11-25T02:59:03.515Z'
---
## Problem

Cursor sessions merge `mcpServers.kleron = { url: endpoint.url }` into `<cwd>/.cursor/mcp.json` (`src/main/adapters/cursor/session.ts:139-147`) and re-assert it before each spawn (`:63-73`). The URL embeds the session token (`/mcp/<uuid>`). `.cursor/` usually isn't gitignored (it isn't in this repo), and cleanup on `onStop` swallows errors (`:163`). A crash or a careless `git add .` therefore commits a token URL to the user's repo. The token is per-session and loopback-only, so the real impact is low. The optics ("Kleron writes credentials into your repo") are bad, and it also rewrites a file the user owns.

## Scope

- Check what cursor-agent supports for MCP config: a user-level config path, an env var, a CLI flag or a config dir override. Use one that keeps the token out of the working tree. Verify the CLI's real flags; don't copy them from another brand.
- If only a project-level file works, write the entry without the token (pass the bearer via env/header if Cursor supports `headers`). Also add `.cursor/mcp.json` to `.git/info/exclude`, which is local and never committed, so it can't be staged.
- Sweep stale `kleron` entries from `.cursor/mcp.json` on startup.

## Acceptance

- After a Cursor chat, including one killed with SIGKILL, `git status` in the project shows no change to `.cursor/mcp.json`, or the file holds no token.
- Cursor still sees Kleron's MCP tools.
