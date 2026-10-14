---
taskId: 01M4TNX5XPG8SVH0YDZAT145F8
title: >-
  Agents metrics: estimated cost from catalog pricing, with Kiro credits
  alongside
status: in-review
priority: low
labels:
  - agents-panel
  - analytics
  - cost
workstream: WS9
workstreamId: WS9-26
dependsOn:
  - 01M4TNWWHTN24AK03CWSA687S4
order: 7
created: '2026-10-13T13:05:54.100Z'
updated: '2026-10-13T22:05:20.251Z'
---
**Only Claude (and HTTP once cost is forwarded) reports real USD. Tokens times catalog prices would give every token-reporting brand a comparable figure.**

The OpenRouter and Vercel Gateway catalogs carry per-million-token prices (`CatalogModelPricing`, `src/shared/httpAgentic.ts:21-22`, `src/shared/delegate/route.ts:121`). They include GPT, Gemini and Claude models, so Codex, Antigravity and Cursor runs can be priced at API-equivalent rates. For subscription users this is arguably the fairer comparison anyway.

## Work
- **Price lookup:** a main-side resolver from a run's model id to `CatalogModelPricing`, reusing the cached catalogs. Map CLI model ids (e.g. `gpt-5.4`, `gemini-*`, `composer-*`) to catalog ids. If there's no confident match, return no estimate; never guess.
- **Estimate:** input, output, cache read and cache write tokens × their rates, where the catalog has cache rates (fall back to the input rate only if the catalog says so). Compute it in the renderer from persisted tokens plus pricing fetched once over IPC, so nothing new is persisted and prices can be refreshed.
- **Cost cell** in `AgentRunTable.vue`:
  - Reported USD shows as today.
  - Otherwise show the estimate with an `est.` marker, and put the rates used in the tooltip.
  - Kiro shows its credits with their unit (`creditUnit`), never converted to dollars.
  - Otherwise `—`.
- **Summary strip:** keep "Cost today" / "Cost this week" as reported USD, and add the estimated part separately (e.g. `$1.20 + ~$0.85 est.`). Reported and estimated must never be silently mixed.

## Acceptance
- Strip totals still equal the Cost column's sums, reported and estimated kept separate.
- Unit tests cover the estimate maths and the model-id mapping (match, no match, cache rates missing).
- Lint and typecheck pass. Ask the user to verify in their dev instance.

Origin: the Agents wide-mode metrics survey (after WS9-21). Depends on the token persistence card.
