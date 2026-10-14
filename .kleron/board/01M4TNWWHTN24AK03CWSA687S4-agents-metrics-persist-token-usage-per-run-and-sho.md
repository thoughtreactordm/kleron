---
taskId: 01M4TNWWHTN24AK03CWSA687S4
title: 'Agents metrics: persist token usage per run and show a Tokens column'
status: in-review
priority: medium
labels:
  - agents-panel
  - analytics
  - store
  - data-shape
workstream: WS9
workstreamId: WS9-25
order: 6
created: '2026-10-13T13:05:44.504Z'
updated: '2026-10-13T20:00:38.001Z'
---
**Tokens are the one usage measure most brands share, but the Agents ledger drops them.**

`agent:usage` already carries cumulative `inputTokens`, `outputTokens`, `cacheReadTokens` and `cacheCreateTokens` from Claude, Codex, Cursor and the HTTP loop, and from Antigravity once its reader card lands. `RunMetrics` in `src/renderer/src/stores/agentRuns.ts:93-110` keeps only cost, turns and files. `persistRun` (`agentRuns.ts:449-467`) and the `agent_runs` table (`src/main/services/migrations/sql/003_agent_runs.sql`, `004_agent_runs_model.sql`) have no token columns. Kiro reports credits, not tokens. Its run should show no tokens, not zero.

## Work
- **Migration:** add nullable `input_tokens`, `output_tokens`, `cache_read_tokens` and `cache_create_tokens` to `agent_runs`. Null means the brand didn't report. Wire them through `ChatDatabase.ts`, the upsert/list IPC, the preload bridge and the shared row type.
- **Store:** `AgentRun` / `RunMetrics` take the cumulative values from `agent:usage`, the same way `costUsd` is taken. `ConversationRunGroup` sums them across a conversation's runs, staying undefined when no run reported.
- **Wide table:** add a **Tokens** column (`AgentRunTable.vue`) showing compact `in / out` (e.g. `182k / 9.4k`). Put cache read/write in the tooltip, along with cache hit rate = cache read ÷ (input + cache read) where cache data exists. Make it sortable by total. Show `—` for brands that don't report tokens.
- **Summary strip:** optionally add "Tokens today" next to "Cost today", using the same local-day bucketing as `runTotals`.

## Acceptance
- Tokens survive a reload and an app restart.
- A run created before the migration loads with null tokens and shows `—`.
- Unit tests cover group summing and the compact token formatter in `runFormat.ts`.
- Lint and typecheck pass. Ask the user to verify the column in their dev instance.

Origin: the Agents wide-mode metrics survey (after WS9-21).
