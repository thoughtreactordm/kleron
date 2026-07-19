---
taskId: 01KV8HR134X34T6K4TX68Y8ZYE
title: Kimi provider (direct Moonshot + via OpenRouter)
status: backlog
priority: medium
labels:
  - kra
  - kimi
  - provider
workstream: WS2
workstreamId: WS2-3
dependsOn:
  - 01KVAZB53FH9CP830JZ7W84R2Y
  - 01KVAZC3D7T1NSJX8G4D1YYH98
  - 01KV8HQT7WEE8H1HT2S1SE5226
effort: high
order: 29
created: '2026-06-16T15:45:34.819Z'
updated: '2026-06-17T14:22:59.640Z'
---
**Agent:** _tbd_ (effort: high) · Kimi (Moonshot) as a full-agentic provider on the KRA core — direct adapter primary, plus available via OpenRouter.

**Goal:** First-class Kimi: a direct **Moonshot** adapter on the shared KRA core (OpenAI-compatible endpoint), full agentic (Kimi K2 native tool-calling) + capability detection. Also surfaces via the OpenRouter adapter when that lands. The direct path lets Kimi precede OpenRouter.

> Implementation specifics defined by the WS2 spike (`kra-runtime-design`).

### Scope (provisional — refined by the spike)
- Direct Moonshot adapter on the KRA core: base URL, API-key auth, model list, capability probe.
- Full agentic loop + Kleron MCP tools + rich UI; marker-grammar fallback if a selected model lacks tools.
- API-key settings (schema + secure storage + UI).
- When the OpenRouter adapter exists, Kimi models also appear there (no extra adapter work).

### Verify
- Direct Kimi runs an agentic loop with tools + rich UI; configurable via API key; also selectable via OpenRouter once that adapter lands.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on the WS2 spike + shared KRA core. OpenRouter availability tracks the OpenRouter card. Push → in-review. Context: [[pre-1-0-backlog-triage]].
