---
taskId: 01M3WX3GAX2RR9JB3V811ZC7B9
title: 'Optional: Kiro delegate runner (kiro:model ids) via headless stream-json'
status: backlog
priority: low
labels:
  - kiro
  - delegator
  - backlog
workstream: WS28
workstreamId: WS28-11
dependsOn:
  - 01M3WX038F6T07KCF8D2WRXH58
  - 01M3WX2YGBPHQ6METZNRJDNCSD
effort: medium
order: 127
created: '2026-10-01T23:34:28.442Z'
updated: '2026-10-01T23:34:31.456Z'
---
**Goal:** Make Kiro routable as a bounded delegate (`kiro:<model>`). This is **not** on the primary-chat critical path. Spec: [[kiro-cli-acp-integration]] § KIRO-9.

### Scope
- A runner using the documented headless mode (`kiro-cli chat --no-interactive --output-format stream-json`). **Verify the actual flags and which engine headless runs on before implementing** (AGENTS.md: CLI flags are brand-specific).
- Reuse the delegate command policy and tool catalog, timeout/abort conventions, and result normalization (`src/main/services/delegate/`). No recursive delegation.
- Add Kiro to the router roster and tier ladders ([[routing-profiles]]) with models from the WS28-9 cache. Pricing/tier placement: Kiro is credit-based, so decide how it fits `sessionBudgetUsd` / `dailyBudgetUsd`.
- Watch for the CLI shell-hook lessons in [[cli-per-run-shell-hooks]].

### Verify
- Kiro can be selected and routed as a delegate, honors cwd and command policy, and reports result/usage/error consistently.
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
Push → in-review.
