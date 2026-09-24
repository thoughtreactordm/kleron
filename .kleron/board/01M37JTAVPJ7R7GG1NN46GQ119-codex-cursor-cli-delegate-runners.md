---
taskId: 01M37JTAVPJ7R7GG1NN46GQ119
title: Codex + Cursor CLI delegate runners
status: in-review
priority: medium
labels:
  - delegator
  - router
  - runner
  - codex
  - cursor
workstream: WS23
workstreamId: WS23-6
effort: high
order: 7
created: '2026-09-23T16:50:39.092Z'
updated: '2026-09-23T22:28:18.537Z'
---
**Goal:** Make Codex (OpenAI) and Cursor models delegate targets, so the router roster covers every brand (decision D3). Model the one-shot runners on `runClaudeDelegate` (`runners.ts:185`, `claude -p --output-format json`). Spec: [[jev-decision-model-integration]] § Runner work.

### Scope
- `runCodexDelegate` and `runCursorDelegate` in `runners.ts`. Add `codex` and `cursor` to `DELEGATE_BRANDS`, with ids `codex:<model>` and `cursor:<model>`.
- **Verify every flag against the real CLIs and the existing adapters** (`src/main/adapters/codex`, `src/main/adapters/cursor`). Do **not** copy flags between brands (AGENTS.md). For each CLI, establish:
  - non-interactive / one-shot invocation
  - JSON or structured output and where the final text lives
  - model selection
  - permission / sandbox mode that confines writes to the project cwd
  - how to disable shell access when `agents.delegator.allowBash` is false
  - usage and cost fields, if any
- **Safety parity:** writes are confined to the cwd and bash is gated by `agents.delegator.allowBash`, the same as the existing delegate tool catalog. If a CLI can't disable shell access, document it and refuse to run that brand with bash disabled, with a clear error. Don't silently run it with more capability.
- Preload handling: pass `files` / `wikiDocs` the same way `runClaudeDelegate` does (prompt-embedded preamble).
- Report `inputTokens` / `outputTokens` / `costUsd` where the CLI exposes them. When cost is unavailable, set a `costUnknown: true` flag on `DelegateRunResult` so budgets (WS23-9) can mark it.
- Timeouts and abort: kill the child process on `signal` abort and on `timeoutSeconds`.

### Tests
- Arg-builder unit tests per brand (bash on/off, model, cwd).
- Output-parser tests from captured CLI JSON fixtures.

### Verify
- `kleron_delegate(model: 'codex:<model>')` and `'cursor:<model>'` each complete a small read task, and a small write task confined to the cwd.
- `npm run lint && npm run typecheck` + vitest green.

### Parallelization
**Serialize with WS23-5** (shared `DELEGATE_BRANDS` + runner dispatch).

### Lifecycle / sign-off
Push → in-review. Needs human verification with both CLIs installed and authenticated.
