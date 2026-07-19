---
taskId: 01KVBHA4VFFCFBQ6SC0T0KK4JC
title: 'KRA — capability auto-detection: OpenRouter/Kimi + cache lifecycle'
status: backlog
priority: medium
labels:
  - kra
  - openrouter
  - kimi
  - main
workstream: WS2
workstreamId: WS2-12
dependsOn:
  - 01KVAZC3D7T1NSJX8G4D1YYH98
order: 54
created: '2026-06-17T19:35:43.214Z'
updated: '2026-06-17T19:39:44.574Z'
---
Remaining capability-auto-detection work, split from WS2-7 after the **Ollama slice landed** (commit `07bf0b6`). Design: [[kra-runtime-design]] (Q3).

**Scope**
- **OpenRouter** `probeModel`: `GET /api/v1/models` → `supported_parameters` ∋ `"tools"`.
- **Kimi/Moonshot**: family-default + verify probe.
- **Cache TTL + manual settings override** — the probe layer (`OllamaService.supportsTools`) caches permanently, invalidated only on pull/delete; add a TTL and a manual override.
- *(Optional)* carry `permissionModes` in the resolved effective caps instead of gating Plan purely in the renderer (current divergence from the Q3 design).

**Blocked on:** the secrets/provider-key card — OpenRouter/Kimi aren't resolvable in `resolveProvider` until it lands.

**Verify:** OpenRouter + Kimi models resolve correct effective caps; cache TTL/invalidation tested; `lint && typecheck` clean.

---
**Resolved early (commit `7b23437`):** the `capabilities.ts` effective-caps cache invalidation gap — removed that redundant cache entirely; the probe cache in `OllamaService` (invalidated on pull/delete) is now the single source of truth.
