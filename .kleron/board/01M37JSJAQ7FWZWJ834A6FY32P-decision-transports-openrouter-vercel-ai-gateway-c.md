---
taskId: 01M37JSJAQ7FWZWJ834A6FY32P
title: 'Decision transports: OpenRouter + Vercel AI Gateway, circuit breaker'
status: in-review
priority: medium
labels:
  - delegator
  - router
  - jev
  - decision-service
  - openrouter
  - vercel
workstream: WS23
workstreamId: WS23-3
dependsOn:
  - 01M37JS7BR4J2EQFSM8K118XTQ
  - 01M37EBH661EXV6NB2ARSXKFNN
effort: high
order: 4
created: '2026-09-23T16:50:13.973Z'
updated: '2026-09-23T21:44:56.123Z'
---
**Goal:** Add the other two Jev transports behind the `DecisionTransport` interface from WS23-2, so users can route decisions through the keys they already have. Also add a circuit breaker so a flaky transport doesn't tax every call. Spec: [[jev-decision-model-integration]] § Transports.

### Scope
- `transports/openrouter.ts` — the request shape **as verified in WS23-1** (expected: `POST {openrouter.baseUrl}/chat/completions`, `model: 'typesafe/jev-1.13'`, `response_format: { type: 'questions', questions }`; adapt if the spike found a different mode). Reuse the OpenRouter base URL/auth resolution in `providers/resolve.ts` (`openrouter.apiKey`, referer/title headers) rather than duplicating it. Request `usage: { include: true }` and map `usage.cost` → `costUsd`.
- `transports/vercelGateway.ts` — `POST https://ai-gateway.vercel.sh/v4/ai/evaluation-model` with the verified slug and headers; auth from `vercelGateway.apiKey` (from WS11-8). Base URL derived from `vercelGateway.baseUrl`'s host.
- `decision.model` → per-transport id mapping (`jev-latest` → `typesafe/jev-1.13` on OpenRouter, verified slug on Vercel). Keep it in a single table in the transports module.
- **Do not** touch `parseOpenRouterModelRow` or add Jev to any chat catalog. Jev is addressed by a fixed id only.
- **Circuit breaker** in `DecisionService`: after N consecutive failures of a transport (default 3), skip it for M minutes (default 5). Auth errors open the breaker immediately. Breaker state is in-memory; unit-test it with an injectable clock.
- Settings UI: a sortable transport order control in `SettingsAI.vue`, showing which transports are configured (key present) and which are not.

### Tests
- A transport test for each against the WS23-1 fixtures (success + bad key + oversize).
- Breaker: opens after N failures, half-opens after M, auth trips it immediately.

### Verify
- With only an OpenRouter key: decisions route via OpenRouter. With only a Vercel key: via Vercel. With all three: the configured order is respected.
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
The Vercel half is blocked on WS11-8 (Vercel Gateway brand/secret). The OpenRouter half can land first if needed. Push → in-review. Needs real-key GUI verification.

### As built (2026-09-23)
- Commits `b0a74a38` (transports + breaker) and `1a8e5269` (Settings test controls) on `ws23/decision-transports`, merged into `model-delegate-updates`.
- OpenRouter uses `/api/alpha/decisions` (WS23-1 route), not chat/completions; no `usage.include` sent (cost is returned anyway). Vercel oversize 503 maps to `http`. Details in the spec's "As built (WS23-3)" note.
- Breaker counts only auth / invalid-answer / network / 5xx / 429; resets on key save/clear and before a manual test.
- Added `decision:test` IPC + "Test routing" and per-transport "Test" buttons in Settings → AI → Decisions (Jev), since nothing consumes DecisionService yet.
- **Verified:** vitest, lint, typecheck green. Real-key GUI test succeeded on all three transports (user, 2026-09-23). Not yet pushed.
