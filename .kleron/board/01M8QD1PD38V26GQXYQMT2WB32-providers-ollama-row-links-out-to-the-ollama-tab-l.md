---
taskId: 01M8QD1PD38V26GQXYQMT2WB32
title: >-
  Providers: Ollama row links out to the Ollama tab, loop settings move there,
  TypeSafe key moves to its transport row
status: in-review
priority: medium
labels:
  - settings
  - providers
  - ollama
  - routing
workstream: WS45
workstreamId: WS45-18
dependsOn:
  - 01M8QD1B5VV37MVA1NNTCYF12G
  - 01M8QD13DF60SVGRG28XJZZVFS
order: 4
created: '2026-11-30T23:36:08.866Z'
updated: '2026-12-01T03:52:30.337Z'
---
Implements `spec-settings-providers` **PR9, PR10**.

**Scope**
- PR9: in the Providers list, the Ollama row links out (`↗`) instead of drilling. Its access line reads "Running · N models", and clicking it opens the Ollama tab. Move `agents.httpAgentic.temperature`, `ollama.numCtx` and `ollama.keepAlive` to the Ollama tab, below the installed-models inventory from WS45-9, as a "Loop" section. WS45-19's per-feature overrides will sit beside them.
- PR10: `typesafe.apiKey` moves to Routing as the key field on the TypeSafe transport row from WS45-15, using `SecretInput`.
- Update `metadata.ts` section mapping and the search and navigation targets for all four keys.

**Done when:** the four keys live in their new places, search finds them there, and the Ollama row opens the Ollama tab. Lint, typecheck and tests pass.
