---
taskId: 01M37EBH661EXV6NB2ARSXKFNN
title: Vercel AI Gateway provider — full agentic brand on KRA core
status: in-progress
priority: medium
labels:
  - kra
  - provider
  - vercel
  - models
workstream: WS11
workstreamId: WS11-8
dependsOn:
  - 01M37EB00QZGBW2ZWAHQNYNJ91
effort: high
order: 1
created: '2026-09-23T15:32:39.748Z'
updated: '2026-09-23T20:20:48.182Z'
---
**Goal:** Add Vercel AI Gateway as a first-class HTTP-agentic brand (`vercel-gateway`), mirroring the OpenRouter integration: in-process tool loop, per-model tool-capability probe, kleron_* tools for tool-capable models, marker-grammar fallback otherwise. Depends on the catalog-generalization card so this is ~one provider file + brand registration.

### API facts (verified 2026-09-23 against live `GET /v1/models`)
- Base URL `https://ai-gateway.vercel.sh/v1`; chat at `/chat/completions` (OpenAI-compat, SSE streaming, tool calling).
- Auth `Authorization: Bearer <AI Gateway API key>` (OIDC tokens also accepted — not relevant for desktop; API key only).
- The live `/models` returns much more than the documented bare OpenAI shape — per row: `id` (`lab/model`), `name`, `type` (`language` | `image` | `video` | `embedding` | …), `modalities.input/output`, `supported_parameters` (∋ `"tools"`), `tags` (`tool-use`, `vision`, `reasoning`, …), `context_window`, `max_tokens`, `pricing`. ~386 rows, 263 `language`, 246 `tool-use`. Listing answered without a key.
- Slugs differ from OpenRouter (e.g. `anthropic/claude-opus-5` vs `anthropic/claude-opus-5.5`) — do not reuse OpenRouter ids.

### Scope
- `src/main/adapters/http-agentic/providers/vercelGateway.ts` — subclass `OpenAiCompatProvider` (`chatPath: '/chat/completions'`, Bearer auth). Catalog via the shared cache helper; row parser: keep `type === 'language'` with `modalities.output` ∋ `text`, `tools` from `supported_parameters` ∋ `"tools"`, `vision` from `modalities.input` ∋ `"image"`, label from `name`. Implement `probeModel`/`listModels`/`invalidateCatalog`.
- `providers/resolve.ts` — `vercel-gateway` case; secret `vercelGateway.apiKey`, setting `vercelGateway.baseUrl` (default above); throw the "not configured" error in the same shape as OpenRouter.
- Brand registration: `AgentBrand` union (`src/shared/adapters/types.ts`), new `src/shared/adapters/vercelGateway.ts` descriptor (copy of `OPENROUTER_ADAPTER`) + `adapters/index.ts`, `HTTP_AGENTIC_BRANDS` in `AgentSessionService.ts`, `AGENT_BRAND_LABELS`/`AGENT_BRAND_ICONS` (`simple-icons:vercel`) in `src/shared/agentBrands.ts`. Audit every other `openrouter` hit (`LocalAgentExecutor`, `delegate/*`, `kleronTools.ts`, `streamEvents.ts`, `ChatPermissionPrompt.vue`, `renderer/types/*`) for brand switches that need the new case.
- Secrets/settings: add `vercelGateway.apiKey` to `SECRET_SETTING_KEYS`; schema + defaults + metadata for `vercelGateway.baseUrl`; wire a section into `components/settings/SettingsAI.vue` (key field + status via SecretsService, base URL) and `useSettingsSearch.ts`.
- Picker: featured shortlist for the brand (hand-picked Gateway ids across labs) registered in the per-brand featured lookup; confirm `AgentSelector.vue` / `useAgentConfig.ts` group + badge it like OpenRouter.
- Command palette entries / shortcuts per the standing policy (mirror whatever OpenRouter ships in `src/shared/commands.ts` / `usePanelCommands.ts`).
- Tests: `__tests__/vercelGatewayProvider.test.ts` (row parsing from a captured fixture, language/tools/vision filtering, sort order), extend `adapters.test.ts`, `agentBrands.test.ts`, `SecretsService.test.ts`.

### Open checks (resolve during implementation)
- **Reasoning stream field:** confirm what field Gateway's SSE deltas use for reasoning and that `parseOpenAiCompatChunk` (`stream.ts`) picks it up, so `agent:reasoning` events render. Override `parseStreamChunk` only if they differ.
- **Usage accounting:** confirm the final chunk carries `usage` so the usage HUD works.
- Out of scope (note for later): `providerOptions.gateway` routing/fallback (`order`, `only`) via a `buildBody` override + a "preferred upstream" setting.

### Verify
- With a key set: pick a tool-capable model (e.g. an Anthropic or OpenAI model) → multi-turn chat streams, calls kleron_* tools (kanban read, wiki search), reasoning shows where supported.
- Tool-less model falls back to marker grammar.
- No key → clear "not configured" state in picker + Settings; bad key → "API key was rejected".
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
Push → in-review. Needs human GUI verification with a real Gateway key.
