---
taskId: 01M6EFN4QH7YV15TM8CXN71DZ6
title: Cap MCP bridge request body size
status: backlog
priority: medium
labels:
  - mcp
  - hardening
workstream: WS33
workstreamId: WS33-4
order: 176
created: '2026-11-02T15:57:09.742Z'
updated: '2026-11-02T15:57:09.742Z'
---
## Why

`@modelcontextprotocol/sdk` 1.32 added a request body size limit to `StreamableHTTPServerTransport` (GHSA-f897-62hf-6gxq, GHSA-46jr-4wx8-v453). `KleronMcpService` doesn't get it. `readJsonBody` (`src/main/services/KleronMcpService.ts`) buffers the whole request with no limit and passes it in as `parsedBody`, which skips the SDK's `readRequestBody` check.

Exposure is limited: the bridge listens on `127.0.0.1`, and both the `/mcp/<token>` and gate paths check a token or handler before reading the body. So this is defense in depth. A runaway or compromised agent with a valid token could still OOM the main process with one huge request.

## Scope

- Give `readJsonBody` a byte cap. Count bytes as chunks arrive and stop reading as soon as the cap is passed, rather than after buffering everything.
- Reply `413` with a JSON-RPC error (`-32000`, matching the SDK's `requestBodyTooLargeMessage` style), and `slog` it.
- Pick a generous cap. Agents legitimately send large payloads (`kleron_create_artifact` HTML, `kleron_wiki_update`, `kleron_wiki_create`), so it should comfortably fit the largest real artifact. Start around 32–64 MB, put it in a named constant, and justify the number in a comment.
- Apply it to both the MCP path and the gate path.
- Unit test: over-cap → 413, connection not left hanging; under-cap → normal handling.

No settings key needed: it's an internal safety limit, not a user preference.
