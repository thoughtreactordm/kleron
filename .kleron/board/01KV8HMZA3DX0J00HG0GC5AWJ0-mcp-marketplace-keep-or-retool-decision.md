---
taskId: 01KV8HMZA3DX0J00HG0GC5AWJ0
title: 'MCP Marketplace: keep or retool decision'
status: backlog
priority: medium
labels:
  - decision
  - mcp
  - marketplace
workstream: WS11
workstreamId: WS11-4
effort: medium
order: 17
created: '2026-06-16T15:43:54.690Z'
updated: '2026-06-16T15:43:54.690Z'
---
**Agent:** _tbd_ (effort: medium) · Evaluate MCP Marketplace direction: (a) better registry API, or (b) retool into a cross-agent MCP manager. Recommend.

**Goal:** It's functional but neglected; the registry API surfaces junk and misses needed servers. Decide between (a) improving discovery/registry, and (b) **retooling into a per-agent MCP manager** (control which agents get which MCP servers; extend the existing "Installed" tab). Lean: (b). Core value = manage/assign, not discovery.

### Scope
- `src/renderer/src/components/settings/SettingsMcpMarketplace.vue` — marketplace UI (search, registry fetch, install).
- `src/renderer/src/components/settings/SettingsMcpLibrary.vue` + `src/main/services/McpLibraryService.ts` — "Installed" tab + data shape.
- `src/main/services/McpRegistryService.ts` — registry.modelcontextprotocol.io client (junk/coverage issues).
- `src/shared/adapters/types.ts:78-84` — `McpInjectionRecipe` is currently global per-brand, not per-agent.
- `src/main/services/McpInstallService.ts` — installed servers stored globally.
- Audit how Claude/Cursor CLIs handle per-agent MCP assignment today.

### Verify
- Decision doc (markdown): recommended direction + rationale; if (b), a wireframe + refactor estimate (McpLibraryService/McpInstallService/adapter layer).

### Lifecycle / sign-off
Decision card; if retool approved, spawns follow-on implementation cards. Push decision doc → in-review. Context: [[pre-1-0-backlog-triage]].
