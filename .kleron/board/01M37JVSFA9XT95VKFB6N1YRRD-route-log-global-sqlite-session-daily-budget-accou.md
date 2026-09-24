---
taskId: 01M37JVSFA9XT95VKFB6N1YRRD
title: Route log (global SQLite) + session/daily budget accounting
status: in-review
priority: medium
labels:
  - delegator
  - router
  - persistence
  - budget
workstream: WS23
workstreamId: WS23-9
dependsOn:
  - 01M37JVCM1E9RCFA39086RN1CZ
effort: high
order: 9
created: '2026-09-23T16:51:26.824Z'
updated: '2026-09-24T00:22:30.115Z'
---
**Goal:** Record every routed delegate job and its outcome (decision D10, "log now, tune later"), and use that record to enforce session and daily budgets (D8). Delegate jobs are in-memory only today, so this adds the first persisted record. Spec: [[jev-decision-model-integration]] § Route log · § Budgets.

### Scope
- **Store:** a global DB with a `project_id` column, because the daily budget spans projects. Follow the global-store pattern from [[professor-global-store]]: reuse its DB plumbing and migration style; don't invent a new one.
  ```sql
  delegate_routes(
    id TEXT PRIMARY KEY, created_at INTEGER, project_id TEXT, conv_id TEXT, job_id TEXT,
    source TEXT, decision_transport TEXT, decision_ms INTEGER, decision_cost_usd REAL,
    task_class TEXT, complexity INTEGER, flags TEXT, confidence REAL,
    base_tier TEXT, final_tier TEXT, model TEXT, hops TEXT,
    outcome TEXT, cost_usd REAL, cost_unknown INTEGER, duration_ms INTEGER, prompt_head TEXT
  )
  ```
  Index on `(created_at)` and `(conv_id)`.
- **Write path:** one row per job at a terminal state (success / failed / timeout / cancelled), written from `DelegateJobService`. Explicit-id jobs are logged too (`source: 'explicit'`) so they count toward spend. `prompt_head` uses the job snapshot's existing truncation, and no other task content is stored.
- **Cost resolution:** the runner's `costUsd` when present, else catalog `pricing` × tokens (WS23-4), else Ollama = 0, else `cost_unknown = 1` (Codex/Cursor per WS23-6). Include `decision_cost_usd` in spend.
- **Budgets:** settings `agents.delegator.router.sessionBudgetUsd` (0 = off, per conversation) and `agents.delegator.router.dailyBudgetUsd` (0 = off, local-midnight rollover).
  - `getBudgetState(convId)` sums spend from the log and feeds the router's budget clamp (WS23-7 dependency injection).
  - Enforcement is **post-hoc**: once exceeded, auto-routing clamps to ≤ cheap. Explicit ids are never blocked.
  - Surface an "over budget" reason in `RouteDecision.reasons`.
- Retention: keep 90 days and prune on startup. No UI in this card beyond the budget fields in the settings tab. Stats and tuning views are backlog.

### Tests
- Repository insert/query, spend sums across the midnight rollover (injectable clock), cost resolution order, and budget clamp wiring.

### Verify
- Run a few routed jobs → rows appear with the right outcome and cost. Set a tiny daily budget → the next auto-route clamps to local or cheap, and an explicit id still runs.
- `npm run lint && npm run typecheck` + vitest green.

### Parallelization
**Serialize with WS23-11.** Both add settings keys and touch the Delegator settings tab.

### Lifecycle / sign-off
Push → in-review.
