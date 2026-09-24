---
taskId: 01M37JSSGZFM2H1CD3S9HK0B4Z
title: 'Catalog enrichment: contextLength + pricing on CatalogModelInfo'
status: in-review
priority: medium
labels:
  - delegator
  - router
  - models
  - catalog
workstream: WS23
workstreamId: WS23-4
dependsOn:
  - 01M37EB00QZGBW2ZWAHQNYNJ91
effort: medium
order: 4
created: '2026-09-23T16:50:21.342Z'
updated: '2026-09-23T21:47:37.404Z'
---
**Goal:** The router needs to know each candidate model's context window and price. Context window drives `needsLongCtx` selection, price drives "Suggest from catalog" and the cost fallback for budgets. Today `parseOpenRouterModelRow` keeps only `id` / `label` / `tools` / `vision`. Spec: [[jev-decision-model-integration]] § Runner work.

### Scope
- Extend the shared `CatalogModelInfo` (created by WS11-7) with optional `contextLength?: number` and `pricing?: { promptPerM: number; completionPerM: number }` (USD per million tokens, normalized).
- **OpenRouter** parser: `context_length` → `contextLength`; `pricing.prompt` / `pricing.completion` are per-token strings, so multiply by 1e6.
- **Vercel Gateway** parser (from WS11-8): `context_window` → `contextLength`; map `pricing` to the same per-M units. Check the live row format.
- **Ollama:** context length from `/api/show` (`model_info.*.context_length`). Cache it alongside the existing tools probe in `OllamaService`. Pricing stays absent (local = free).
- Keep the fields optional everywhere. Consumers must treat missing values as "unknown", not zero.
- No UI change in this card. The picker may optionally show context length as a badge, but that's a nice-to-have and not required.

### Tests
- Extend the provider parser tests with the enriched fields, both from fixtures and when absent.
- Ollama `/api/show` context parse test.

### Verify
- `httpAgentic:listModels('openrouter')` rows carry `contextLength` + `pricing`.
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
Blocked on WS11-7. The Vercel half is also blocked on WS11-8; if WS11-8 hasn't landed yet, the Vercel parser is extended there instead. Push → in-review.
