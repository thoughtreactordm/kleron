---
taskId: 01KV8HQT7WEE8H1HT2S1SE5226
title: 'OpenRouter provider (full agentic, on KRA core)'
status: in-progress
priority: low
labels:
  - kra
  - openrouter
  - provider
workstream: WS2
workstreamId: WS2-2
dependsOn:
  - 01KVAZB53FH9CP830JZ7W84R2Y
  - 01KVAZC3D7T1NSJX8G4D1YYH98
effort: high
order: 0
created: '2026-06-16T15:45:27.804Z'
updated: '2026-09-04T02:52:31.728Z'
---
**Agent:** _tbd_ (effort: high) · OpenRouter as a full-agentic adapter on the provider-agnostic KRA runtime.

**Goal:** Add OpenRouter (HTTP model gateway) as an adapter on the shared KRA core: full agentic (tool loop + core tools), per-model capability auto-detection, Kleron MCP tools, rich-UI parity. API-key authenticated.

> Implementation specifics are defined by the WS2 spike (`kra-runtime-design`). This card is the OpenRouter adapter once the shared core lands.

### Scope (provisional — refined by the spike)
- New adapter under the KRA core (alongside the Ollama adapter): base URL, API-key auth, model list, per-model capability probe (OpenRouter model metadata / supported params), request/response quirks.
- Capability auto-detection → marker-grammar fallback for tool-less models.
- API-key settings (schema + secure storage + settings UI).
- Register brand + parser dispatch; wire into `AgentSessionService`.

### Verify
- A tool-capable OpenRouter model runs an agentic loop with Kleron MCP tools + rich UI; a tool-less model falls back to marker grammar; API key configured via settings.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on the WS2 spike + shared KRA core. Push → in-review. Context: [[pre-1-0-backlog-triage]].
