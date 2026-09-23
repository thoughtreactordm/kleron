---
taskId: 01M37EB00QZGBW2ZWAHQNYNJ91
title: Generalize HTTP-agentic model catalog plumbing (de-OpenRouter the picker IPC)
status: in-review
priority: medium
labels:
  - kra
  - refactor
  - models
  - openrouter
workstream: WS11
workstreamId: WS11-7
effort: medium
order: 5
created: '2026-09-23T15:32:22.165Z'
updated: '2026-09-23T20:20:46.712Z'
---
**Goal:** Make the model-catalog path brand-agnostic so any OpenAI-compat gateway (Vercel AI Gateway next, then Kimi/Together/Groq) plugs in by writing one provider file — not by cloning a parallel IPC + composable + type stack. Prerequisite for the Vercel AI Gateway brand card.

### Context
The `HttpProvider` seam (`src/main/adapters/http-agentic/providers/types.ts`) is already generic — `listModels()`/`probeModel()` are per-provider. But the renderer-facing catalog plumbing is OpenRouter-named end to end, so a second gateway would duplicate all of it (violates Golden Rule 1).

### Scope
- `src/shared/openrouter.ts` → rename `OpenRouterModelInfo` to a shared `CatalogModelInfo` (`{id, label, tools, vision}`), e.g. in `src/shared/httpAgentic.ts`. Keep `OPENROUTER_FEATURED_MODELS` but move featured lists behind a `Record<brand, readonly string[]>` lookup.
- `src/main/ipc/openrouterHandlers.ts` → one `httpAgentic:listModels(brand, { force })` handler calling `resolveProvider(brand).listModels()`; add an optional `invalidateCatalog()` to `HttpProvider` (no-op default in `OpenAiCompatProvider`) instead of the brand-specific `invalidateOpenRouterCatalog` + `instanceof` check. Keep the `NOT_CONFIGURED` / `UNAUTHORIZED` error mapping, parameterized by brand label.
- `ModelInfo.label` in `providers/types.ts` is optional while the picker needs it — reconcile with `CatalogModelInfo` rather than keeping two shapes.
- Preload bridge (`src/preload/index.ts`, `index.d.ts`) — replace the openrouter-specific method.
- `src/renderer/src/composables/useOpenRouterModels.ts` → `useCatalogModels(brand)` (per-brand cache/state); update consumers: `stores/chat.ts:2861`, `AgentSelector.vue`, `useAgentConfig.ts`, `CommandPalette.vue`/`usePanelCommands.ts` if they call it.
- Optionally extract the TTL + in-flight-dedupe catalog cache from `providers/openrouter.ts` into a small reusable helper keyed by `baseUrl|auth` so the next provider doesn't copy it.
- Update `__tests__/openrouterProvider.test.ts` + `chat.selection.test.ts` for the renames.

### Verify
- OpenRouter picker behaves identically: featured shortlist pre-search, full catalog on search, tools-first sort, refresh (`force`) works, missing-key and 401 states still surface correctly.
- No remaining `openrouter:listModels` / `useOpenRouterModels` references (`grep -ri openrouter src` hits only provider/brand/settings code).
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
Pure refactor, no behavior change. Push → in-review. Unblocks the Vercel AI Gateway brand card.
