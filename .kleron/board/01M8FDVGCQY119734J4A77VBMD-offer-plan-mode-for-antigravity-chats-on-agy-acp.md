---
taskId: 01M8FDVGCQY119734J4A77VBMD
title: Offer Plan mode for Antigravity chats on agy acp
status: in-review
priority: medium
labels:
  - antigravity
  - acp
workstream: WS40
workstreamId: WS40-7
dependsOn:
  - 01M8ET7ZFNWDHPW3420YDEK7M7
order: 0
created: '2026-11-27T21:16:19.218Z'
updated: '2026-11-27T21:51:28.136Z'
---
## Why

WS40-5 already maps Kleron's Plan to agy's `plan` mode: `agyConfigFor` in `src/main/adapters/antigravity/agyChat.ts` sets it, and it was set live. But the composer never offers Plan for Antigravity. `ANTIGRAVITY_ADAPTER.permissionModes` (`src/shared/adapters/antigravity.ts`) is `['default', 'auto']`, because Cascade's 'ask' mode didn't gate `write_to_file`. That reason belongs to Cascade, not to agy.

## First: check what agy's plan mode does

agy describes `plan` as "Plan carefully before executing a task". That doesn't say read-only. WS40-3 left its write behaviour unknown. Before exposing it, run the probe (`scripts/spike-agy-acp-probe.mjs` or the gitignored `.claude/ws40-live` harness) with a prompt that invites edits and a shell command in `plan` mode:
- Does agy write files or run commands without asking?
- Does it ask permission for them?
- Or does it only produce a plan (and how does it hand off: a `plan` update, prose, or a wait for approval)?

Record the answer in wiki `spike-agy-acp-probe`.

## Approach (if plan mode holds back writes, or asks before them)

- Expose Plan only on the agy ACP transport, and only when the session's `mode` option offers `plan`. Follow Kiro's pattern: `KIRO_ADAPTER` vs `KIRO_ADAPTER_NO_PLAN` chosen per catalog in `useAgentConfig.ts` (`buildKiroAgents`). Cascade stays `['default', 'auto']`.
- The catalog has to carry the modes: add them to `antigravity:listModels` (from the catalog session's `configOptions`), alongside `account`.
- Leaving Plan should restore `default`. Today `agyModeFor` maps Default → `default` directly, so check that a stale `plan` can't stick.
- If agy emits ACP `plan` updates, decide whether they feed Kleron's plan card (Kiro ignores them because its `taskSource` is `mcp`).

## If plan mode writes anyway

Don't expose it. Note why on `ANTIGRAVITY_ADAPTER`, and close this card with the probe finding.

## Done when

- The composer shows Plan for an Antigravity model on agy ACP, and not on Cascade or a session without `plan`.
- A Plan turn in the real app (headless harness is fine) doesn't change files, or asks before it does.
- Unit tests cover the adapter choice and the mode mapping. Lint, typecheck and tests pass.
