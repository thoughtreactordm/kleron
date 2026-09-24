---
taskId: 01M37JT2P48EFNVVQPEY8XC743
title: >-
  HTTP delegate runner for OpenRouter + Vercel Gateway (generalize
  runKraDelegate)
status: in-review
priority: medium
labels:
  - delegator
  - router
  - runner
  - openrouter
  - vercel
  - kra
workstream: WS23
workstreamId: WS23-5
dependsOn:
  - 01M37EB00QZGBW2ZWAHQNYNJ91
effort: high
order: 3
created: '2026-09-23T16:50:30.722Z'
updated: '2026-09-23T22:09:43.763Z'
---
**Goal:** Let `kleron_delegate` run on any HTTP-agentic brand, not just Ollama. Today `DELEGATE_BRANDS = ['ollama', 'claude', 'antigravity']` (`delegateId.ts:8`) and `runKraDelegate` (`runners.ts:93`) is Ollama-only. This card is useful on its own (explicit `openrouter:…` ids) and widens the router's roster. Spec: [[jev-decision-model-integration]] § Runner work.

### Scope
- Generalize `runKraDelegate` to take a brand and resolve the provider through `resolveProvider(brand)` for every `HTTP_AGENTIC_BRANDS` member (`ollama`, `openrouter`, `vercel-gateway` once WS11-8 lands). Keep Ollama behavior identical (native `/api/chat`, `ollama.numCtx`; see [[ollama-v1-ignores-num-ctx]]).
- Add `openrouter` (and `vercel-gateway`) to `DELEGATE_BRANDS`. `parseDelegateId` splits on the first colon, so `openrouter:anthropic/claude-haiku-4.5` already parses. Add tests to prove it.
- Tool-capable models get the delegate tool catalog (`toolCatalog.ts`) natively. Tool-less models fall back to the marker grammar, the same as chat. Write confinement to the cwd and the `agents.delegator.allowBash` gate are unchanged.
- **Cost:** OpenRouter requests `usage: { include: true }` and reports `usage.cost` → `costUsd`. Vercel reports its gateway cost if one is returned; otherwise leave it undefined. Pricing × tokens is a router-side fallback (WS23-9), not the runner's job.
- Clear errors for "not configured" / "API key rejected", in the same shape as chat.

### Tests
- `delegateId.test.ts`: new brands, slash-containing model ids.
- Runner test with a stubbed provider: native tools path, marker path, usage/cost mapping.

### Verify
- `kleron_delegate(model: 'openrouter:<cheap tool model>')` completes a read-and-digest task and reports tokens + cost in `kleron_delegate_await`.
- `npm run lint && npm run typecheck` + vitest green.

### Parallelization
**Serialize with WS23-6.** Both edit `DELEGATE_BRANDS` in `delegateId.ts` and the runner dispatch in `delegate/index.ts`.

### Lifecycle / sign-off
Blocked on WS11-7. The Vercel brand also needs WS11-8. Push → in-review. Needs a real-key check.
