---
taskId: 01M3JHDCYVD0NE4TR49SF4JSYP
title: Antigravity ctx from the language server
status: triage
priority: medium
labels:
  - ctx
  - usage-hud
  - antigravity
triageKind: suggestion
dependsOn:
  - 01M3JHD7GGPCJ18V4001Q4F6BW
order: 11
created: '2026-09-27T22:57:45.413Z'
updated: '2026-09-27T22:58:13.193Z'
---
Card C6 of the ctx + plan usage review (2026-09-27). Sibling cards: C1 = 01M3JHD62G…, C2 = 01M3JHD7GG…, C3 = 01M3JHD90N…, C4 = 01M3JHDACT…, C5 = 01M3JHDBSX….

Depends on: C2 (01M3JHD7GGPCJ18V4001Q4F6BW)

## Why
F9.

The Antigravity adapter does not emit `agent:usage` events despite context window data being available in the model catalog and potential token metrics in step metadata. Consequently, Antigravity chats display no context bar, lifetime, or turn count metrics.

## Findings covered

### F9: Antigravity emits no `agent:usage`; step `modelUsage` and the model catalog's context window are never read

- **Severity**: medium
- **Status**: CONFIRMED (absence) / PLAUSIBLE (data)
- **Brand(s)**: Antigravity
- **File:line**: `src/main/adapters/antigravity/AntigravityCascadeClient.ts:150`; `AntigravityServerManager.ts:157`, `687`; `src/main/services/usage/providerUsageHost.ts:83`

What happens. `src/main/adapters/antigravity/session.ts` emits turn, task, error and complete events but never `agent:usage`. `CascadeStepMetadata.modelUsage?: Record<string, unknown>` is declared (`AntigravityCascadeClient.ts:150`) and never read; no test fixture in `__tests__` contains a `modelUsage` payload, so its contents (token counts or not) are PLAUSIBLE. The model catalog already yields the context window per model (`AntigravityServerManager.ts:157`, `687`; `PROTOCOL.md:81-89`: `ModelDetails.maxTokens` is the context window, 1,048,576 for every current Gemini agent model), and the usage host already injects `AntigravityServerManager.shared()` into the usage fetcher (`providerUsageHost.ts:83`).

Cross-over already done. The HUD falls back to `agentConfigFor(convId).model` for Antigravity's model identity (`ChatUsageHUD.vue:453-455`) so pooled plan windows resolve; that same fallback would give the ctx bar its `contextLimit` without any stream data.

Fix direction. Step 1 (no probe needed): emit `agent:usage` with `contextLimit` from the catalog and `turnCount`/`sessionStartedAt` from the session. Step 2 (probe): capture a live trajectory step's `metadata.modelUsage`; if it carries prompt and completion counts, emit `contextUsedTokens` and totals.

Verify. Fixture test for step 1; a live probe note added to `PROTOCOL.md` for step 2.

## Scope
`antigravity/session.ts` emit `agent:usage`; `AntigravityServerManager` catalog for the window (already available); probe of `CascadeStepMetadata.modelUsage`.

## Files
- `src/main/adapters/antigravity/session.ts` (agent:usage emission)
- `src/main/adapters/antigravity/AntigravityCascadeClient.ts:150` (CascadeStepMetadata.modelUsage declaration)
- `src/main/adapters/antigravity/AntigravityServerManager.ts:157`, `687` (model catalog and context window resolution)
- `src/main/services/usage/providerUsageHost.ts:83` (AntigravityServerManager injection)
- `src/renderer/src/components/chat/ChatUsageHUD.vue:453-455` (agentConfigFor model fallback)
- `PROTOCOL.md:81-89` (ModelDetails.maxTokens protocol documentation)

## Acceptance
- [ ] Antigravity chats show lifetime, turn count, and a ctx bar with the catalog window as denominator.
- [ ] If `modelUsage` carries token counts, `contextUsedTokens` and totals come from it; if not, the HUD shows the limit and "usage not reported" rather than nothing.
- [ ] Probe result recorded in `PROTOCOL.md`.

## Test plan
Fixture test for step 1; a live probe note added to `PROTOCOL.md` for step 2.

## Open questions
4. Antigravity: what does `CascadeStepMetadata.modelUsage` contain on a PLANNER_RESPONSE step?

## Source
From the ctx + plan usage code review, 2026-09-27 (docs/plans/usage-port/ctx-review.md, gitignored).
