---
taskId: 01M3JHD7GGPCJ18V4001Q4F6BW
title: 'One context-window table, per-brand context limits'
status: todo
priority: high
labels:
  - ctx
  - usage-hud
  - quick-win
triageKind: bug
order: 124
created: '2026-09-27T22:57:39.836Z'
updated: '2026-11-27T15:51:28.316Z'
---
## Status (2026-11-27 hygiene pass)

**Already landed (PR #112, `fix(ctx)`):** in `StreamParserService.ts`, Sonnet 5 / Haiku 5 are in the native 1M table, learned windows are stored under the reported, canonical and configured ids, and `parentContextWindow()` uses the session's own model rather than the max over `modelUsage`. http-agentic picks up the catalog `contextLength` (`http-agentic/capabilities.ts`, `providers/catalogFields.ts`).

**What's left:**
- The single `contextWindowFor(brand, model)` helper that every consumer uses. `NATIVE_1M_MODEL` is still its own table.
- Kimi context limits once its adapter exists (`providers/resolve.ts` still throws "adapter is not wired yet"; see WS2-3).
- `sessionStartedAt` and `turnCount` on the http-agentic `agent:usage` event.

Moved back to To Do in the 2026-11-27 hygiene pass: nothing had been in flight since 2026-09-28.

Card C2 of the ctx + plan usage review (2026-09-27). Sibling cards: C1 = 01M3JHD62G…, C3 = 01M3JHD90N…, C4 = 01M3JHDACT…, C5 = 01M3JHDBSX…, C6 = 01M3JHDCYV….

## Why
F3, F6, the Codex and Antigravity denominators in C5 (01M3JHDBSX…)/C6 (01M3JHDCYV…). Three places encode context windows today (`NATIVE_1M_MODEL`, `modelCapabilities.ts`, OpenRouter catalog) and none is used by all consumers.

Context limit resolution currently suffers from fragmentation and hardcoded brand assumptions. Sonnet 5 is absent from the native 1M regex table, the learned-window cache lookup never hits due to model ID mismatches, and the HTTP-agentic loop improperly uses Ollama's `num_ctx` for all HTTP providers (such as OpenRouter, Kimi, and Vercel), leading to inaccurate or missing context usage bars across multiple brands.

## Findings covered

### F3: Context limit fallback misses Sonnet 5; learned-window cache keyed so it never hits; `modelUsage` max can pick a subagent's window

- **Severity**: medium
- **Status**: CONFIRMED (Sonnet 5 CLI default: PLAUSIBLE)
- **Brand(s)**: Claude
- **File:line**: `src/main/services/StreamParserService.ts:40-64`, `485-486`, `695-696`, `852-860`

What happens. `fallbackContextLimit` (`57-64`) checks a learned map, then `[1m]`, then `NATIVE_1M_MODEL = /opus-5|opus-4-8|opus-4-7|fable/`. Kleron passes `claude-sonnet-5` for the Sonnet 5 entry (`src/renderer/src/composables/useAgentConfig.ts:110-112`); the regex does not match it, so the denominator is 200,000 until `result.modelUsage` arrives. The API reference loaded for this review lists Sonnet 5 at 1M; whether the Claude Code CLI defaults Sonnet 5 to 1M (rather than gating it behind `[1m]` as it does for 4.6) is not verifiable from this repo, hence PLAUSIBLE for the visible effect.

The learned map is keyed by the id the CLI reports in `modelUsage` (capture: `claude-haiku-4-5-20251001`, a dated id) but looked up with `this.configuredModel ?? model` (`486`, `696`), and `configuredModel` is Kleron's id (`haiku`, `claude-sonnet-5`, `claude-opus-4-6[1m]`). The lookup therefore never hits for any Kleron entry, and the "seed later sessions from turn 1" intent of `learnedContextWindows` (`42-46`) does not work. `modelUsage` also carries `canonicalModel` (`claude-haiku-4-5`), which is a better key.

`modelUsage` upgrade takes the maximum window across all models in the turn (`852-860`). Subagent models appear in `modelUsage` (F11), so a subagent on a larger-window model raises the parent's denominator.

Failure scenario. Sonnet 5 chat, turn 1 at 320K context: the HUD shows 100% red (clamped, `ChatUsageHUD.vue:315-322`) until the first `result`, then 32%. Every new session repeats this because the learned map never hits. Opus 4.6 (200K) parent spawning a Sonnet 5 (1M, if native) subagent: parent bar drops to a fifth of its true value after the `result`.

Fix direction. One shared `contextWindowFor(brand, modelId)` helper (the shape already exists as `contextWindowTokens` in `src/shared/modelCapabilities.ts`) replacing the regex, with Claude entries for the models Kleron ships; learn windows keyed by both the configured id and `canonicalModel`; take the window of the parent's model (the `system/init` model, or the entry whose id matches) rather than the max.

Verify. Unit test `fallbackContextLimit` for every Claude id in `useAgentConfig.ts`; a fixture where `modelUsage` has two models and assert the parent's window is chosen; a two-session test asserting the second parser seeds from the first's learned window.

### F6: HTTP-agentic context limit is Ollama `num_ctx` for every brand

- **Severity**: high
- **Status**: CONFIRMED
- **Brand(s)**: Ollama, OpenRouter, Kimi, Vercel Gateway
- **File:line**: `src/main/adapters/http-agentic/session.ts:205-212`, `342-363`

What happens.

```ts
const contextUsedTokens = (u.inputTokens ?? 0) + (u.outputTokens ?? 0)
const contextLimit = this.contextWindow()
```

`contextWindow()` reads `settingsService.get('ollama.numCtx')` (`205-212`) regardless of `entry.brand`. The OpenRouter catalog already parses `context_length` into `ModelInfo.contextLength` (`providers/openrouter.ts:120`, `src/shared/httpAgentic.ts:20`) and `src/shared/modelCapabilities.ts` has windows for GPT models; neither is consulted.

Failure scenario. OpenRouter `anthropic/claude-sonnet-5` (1M) with `ollama.numCtx = 32768`: the bar reaches 100% red at 32K. With `ollama.numCtx` unset, OpenRouter, Kimi and Vercel show no bar at all even though every turn reports prompt tokens. Ollama itself is right only when `numCtx` is set, otherwise unknown.

Fix direction. Resolve the limit per brand: Ollama from `numCtx` (then the model's `context_length` from `/api/show`), OpenRouter and Vercel from the catalog `contextLength`, Kimi from a small table. Route through the shared helper proposed in F3.

Verify. Session test per brand with a stubbed catalog: assert `contextLimit` on the emitted `agent:usage`.

## Scope
`src/shared/modelCapabilities.ts` (add Claude entries for every id in `useAgentConfig.ts` and a `contextWindowFor(brand, model)` helper); `StreamParserService.ts:40-64` (replace the regex; key the learned map by configured id and `canonicalModel`; choose the parent model's window, not the max); `http-agentic/session.ts:205-212` (per-brand resolution: `numCtx`, catalog `contextLength`, table).

## Files
- `src/shared/modelCapabilities.ts` (model capabilities and contextWindowTokens definitions)
- `src/renderer/src/composables/useAgentConfig.ts:110-112` (configured model IDs)
- `src/main/services/StreamParserService.ts:40-64`, `485-486`, `695-696`, `852-860` (fallbackContextLimit regex, learnedContextWindows cache, and modelUsage window selection)
- `src/main/adapters/http-agentic/session.ts:205-212`, `342-363` (contextWindow resolution and agent:usage emission)
- `src/main/adapters/http-agentic/providers/openrouter.ts:120` (catalog context_length parsing)
- `src/shared/httpAgentic.ts:20` (ModelInfo contextLength field)

## Acceptance
- [ ] `fallbackContextLimit` returns 1,000,000 for `claude-sonnet-5`, `claude-opus-5-5`, `claude-fable-5-1`, and 200,000 for `haiku` and `claude-sonnet-4-6`, matching the CLI's defaults once confirmed (open question 2).
- [ ] After one `result` with `modelUsage`, a second parser for the same configured id seeds the learned window on turn 1.
- [ ] A `modelUsage` with a subagent model does not change the parent's `contextLimit`.
- [ ] OpenRouter and Vercel sessions emit `contextLimit` from the catalog; Ollama from `numCtx`; Kimi from the table; no brand reads `ollama.numCtx` unless it is Ollama.
- [ ] http-agentic `agent:usage` also carries `sessionStartedAt` and `turnCount`.

## Test plan
unit tests per id; session tests per brand with stubbed catalogs.

## Open questions
2. Does Claude Code default Sonnet 5 (and Opus 5.5) to the 1M window, or gate it behind `[1m]` as for 4.6? A one-turn capture's `modelUsage.contextWindow` answers it.

## Source
From the ctx + plan usage code review, 2026-09-27 (docs/plans/usage-port/ctx-review.md, gitignored).

## Progress (2026-09-28, feat/provider-usage)
Done in the provider-usage PR (commit `fix(ctx): use each model's real context window for the ctx bar`):
- HTTP-agentic context limit is per brand: Ollama keeps `num_ctx`; OpenRouter and Vercel use their catalog `contextLength` (carried through `probeModel`).
- Claude: `sonnet-5` is a native 1M model; learned windows are stored under `canonicalModel` and the configured id, so later sessions seed from turn 1; the window comes from the session's own model in `result.modelUsage` (`parentContextWindow`), not the largest entry.

Not done yet (why this card is back in progress):
- One shared `contextWindowFor(brand, model)` in `src/shared/modelCapabilities.ts` replacing the `NATIVE_1M_MODEL` regex.
- A Kimi context limit (Kimi currently gets none; its usage fetcher also moved to `feat/provider-usage-kimi-cursor`).
- `sessionStartedAt` / `turnCount` on the http-agentic `agent:usage` event.
