---
taskId: 01M3JHDBSXZ964H0XPPV2XFRY4
title: Codex ctx bar and honest cache figure
status: triage
priority: medium
labels:
  - ctx
  - usage-hud
  - codex
triageKind: suggestion
dependsOn:
  - 01M3JHD7GGPCJ18V4001Q4F6BW
order: 10
created: '2026-09-27T22:57:44.231Z'
updated: '2026-09-27T22:58:12.510Z'
---
Card C5 of the ctx + plan usage review (2026-09-27). Sibling cards: C1 = 01M3JHD62G…, C2 = 01M3JHD7GG…, C3 = 01M3JHD90N…, C4 = 01M3JHDACT…, C6 = 01M3JHDCYV….

Depends on: C2 (01M3JHD7GGPCJ18V4001Q4F6BW)

## Why
F7.

Codex parser does not emit context token usage or context limit metrics, preventing the HUD from rendering a context bar for Codex sessions. In addition, cached tokens are presented alongside input tokens as if they were disjoint additions rather than a subset, distorting the perceived token volume.

## Findings covered

### F7: Codex has no ctx bar; `cached_input_tokens` shown beside `input_tokens` as if disjoint

- **Severity**: medium
- **Status**: CONFIRMED (no ctx) / PLAUSIBLE (overlap)
- **Brand(s)**: Codex
- **File:line**: `src/main/services/CodexParserService.ts:234-254`, `300-313`

What happens. `CodexParser` emits totals and `turnCount` but never `contextUsedTokens` or `contextLimit` (`242-253`), so `contextPct` is null (`ChatUsageHUD.vue:317`) and Codex chats show no ctx bar. `cached_input_tokens` is added to `cacheReadTokens` (`304`) and shown beside `inputTokens`; on OpenAI accounting `cached_input_tokens` is a subset of `input_tokens` (PLAUSIBLE; not verifiable here), so "in 300K / cache 250K" reads as 550K of work when it is 300K.

Data that exists. `src/shared/modelCapabilities.ts` carries `contextWindowTokens` for the GPT entries (1,050,000 and 400,000). The new `codexUsage.ts` already scans rollout logs for `token_count` events and reads `last_token_usage` (`425-462`); the same payload's `info` object also carries `model_context_window` in Codex's telemetry (PLAUSIBLE; the fetcher does not read that key). Whether `turn.completed.usage` is per turn or cumulative for the thread is also unverified; the test fixture assumes additive (`CodexParserService.test.ts:31-35`), and if it is cumulative the totals double from turn 2.

Fix direction. Emit `contextLimit` from the shared window helper for the configured model; emit `contextUsedTokens` from the last request's `input_tokens + output_tokens` when the exec JSON exposes per-request usage, else from `last_token_usage` in the rollout log. Present cache as a share of input, not an addition.

Verify. Capture one two-turn `codex exec --json` session and one rollout log; pin the fixture; assert totals and ctx.

## Scope
`CodexParserService.ts`; `codexUsage.ts` (read `model_context_window` and `last_token_usage.input_tokens` if present); shared helper from C2 (01M3JHD7GG…).

## Files
- `src/main/services/CodexParserService.ts:234-254`, `300-313` (Codex usage emission and cache token accumulation)
- `src/main/services/usage/codexUsage.ts:425-462` (rollout log scanner for token_count and last_token_usage)
- `src/shared/modelCapabilities.ts` (GPT contextWindowTokens definitions)
- `src/renderer/src/components/chat/ChatUsageHUD.vue:317` (contextPct rendering)
- `src/main/services/CodexParserService.test.ts:31-35` (test fixture for turn.completed.usage)

## Acceptance
- [ ] Codex chats show a ctx bar with `contextLimit` from the shared table and `contextUsedTokens` from the last request.
- [ ] Cache is shown as a share of input, not as an addition.
- [ ] Verified whether `turn.completed.usage` is per turn or cumulative; the parser and test match the wire.

## Test plan
two-turn `codex exec --json` capture and one rollout log pinned as fixtures.

## Open questions
3. Codex: is `turn.completed.usage` per turn or cumulative for the thread, and does the exec JSON expose per-request usage? Does the rollout `token_count.info` carry `model_context_window`?

## Source
From the ctx + plan usage code review, 2026-09-27 (docs/plans/usage-port/ctx-review.md, gitignored).
