---
taskId: 01M37JS7BR4J2EQFSM8K118XTQ
title: DecisionService core + TypeSafe transport
status: in-review
priority: high
labels:
  - delegator
  - router
  - jev
  - decision-service
workstream: WS23
workstreamId: WS23-2
dependsOn:
  - 01M37JRVNF7Z2SQJEAEHVK5AFR
effort: high
order: 2
created: '2026-09-23T16:50:02.743Z'
updated: '2026-09-23T21:24:44.050Z'
---
**Goal:** Build the generic, non-streaming decision seam: `decide(state, questions) → validated typed answers`. It is **not** an `HttpProvider`: no stream, no tools, no `TurnEmitter`. The router (WS23-7) is its first consumer; later consumers such as kanban triage reuse it unchanged. Spec: [[jev-decision-model-integration]] § Layer 1.

### Scope
- `src/shared/decision/types.ts` — `DecisionQuestion` (`choice` / `score` / `noul`), `DecisionAnswer`, `DecisionRequest`, `DecisionResult`, `DecisionTransportId`. Adjust the answer shapes to whatever WS23-1 verified.
- `src/main/services/decision/` — **electron-free core** so vitest can reach it ([[vitest-no-electron-stub]]):
  - `types.ts` — the `DecisionTransport` interface (`id`, `isConfigured()`, `decide(req)`).
  - `DecisionService.ts` — walks the configured transport order, filtered to `isConfigured()`; first success wins. Per-attempt timeout (`decision.timeoutMs`, default 1500) combined with the caller's `AbortSignal`.
  - `validate.ts` — every answer is checked against its question: choice ∈ criteria keys, level ∈ rubric keys, probability ∈ [0,1], and no missing keys. On failure throw `DecisionError('invalid-answer')` and never guess.
  - Typed errors: `DecisionUnavailableError` (no transport succeeded; carries per-transport causes) and `DecisionError` (`invalid-answer` | `oversize` | `auth` | `timeout`). The service has **no** generic fallback; fallbacks belong to consumers.
  - `truncateState(text, tokenBudget≈24k)` — head+tail truncation helper, exported for consumers.
  - Pre-flight guards: ≤255 choice options, 2–10 score levels. A violation is a programming error and throws before the network call.
  - `transports/typesafe.ts` — `POST /v1/systemone` with the verified auth header, mapping the response to `DecisionResult` (usage, cost = input tokens × published rate).
- Thin electron wrapper (`index.ts`) that reads secrets and settings and exposes a singleton `getDecisionService()`.
- Settings in `src/shared/settings/{types,defaults,metadata}.ts` (**not** `schema.ts`): `decision.transports` (default `['typesafe','vercel-gateway','openrouter']`), `decision.model` (`jev-latest`), `decision.timeoutMs` (1500).
- Secret `typesafe.apiKey` added to `SECRET_SETTING_KEYS`. Add a TypeSafe section in `SettingsAI.vue` (key field + status), plus `useSettingsSearch.ts` entries.

### Tests
- `DecisionService.test.ts`: order and fallthrough, timeout, abort, all-fail → `DecisionUnavailableError` carrying its causes.
- `validate.test.ts`: every answer type in both valid and invalid forms.
- `typesafeTransport.test.ts`: against the WS23-1 fixture, including error fixtures.

### Verify
- With a TypeSafe key: a scratch call returns validated answers. Without a key the service reports unavailable.
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
Push → in-review.
