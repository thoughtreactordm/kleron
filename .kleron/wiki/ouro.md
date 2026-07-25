---
title: Ouro loops
created: '2026-07-24T19:00:00.000Z'
updated: '2026-07-25T19:40:00.000Z'
---
# Ouro loops

Ouro is Kleron’s **agentic loop builder** — a Vue Flow canvas of typed nodes that the local runtime walks, gates, and (optionally) loops. Graphs live as git-tracked `.kleron/loops/*.ouro.json` files. Runs persist in SQLite so a paused checkpoint survives an app restart.

Open the **Ouro** panel (command palette → “Open Ouro Panel”, or View → Ouro). Use **New Ouro from template** to clone a starter, or build from the node palette.

## Node kinds

| Kind | Role |
| --- | --- |
| **Task** | Run a prompt on an executor (local CLI, cheap local model, Claude cloud, Codex cloud). |
| **Guard** | Hybrid gate: deterministic predicates ± an optional LLM judge, then an action. |
| **Branch** | Route on a prior verdict / decision (`continue`, `stop`, `approve`, …). |
| **Loop Back** | Jump to a target node — the actual loop. Honours per-node + graph iteration caps. |
| **Board Source** | Pull kanban cards from a column and advance them through `stageStatuses`. |
| **Human** | Checkpoint: approve / reject / edit-and-continue. |
| **Notify** | Toast, desktop push, or blocking **alarm** (no pause unless channel is `alarm`). |

## Guard vocabulary

A `GuardSpec` blends measurable checks with optional judgment:

### Deterministic predicates

Evaluated in-process. Any trip fires `onTrigger`.

| Predicate | Trips when… |
| --- | --- |
| `iterations` | Run iteration count reaches `max` |
| `wallClock` | Wall-clock ms since start exceeds `maxMs` |
| `tokenBudget` | Cumulative tokens ≥ `max` |
| `costUsd` | Cumulative USD cost ≥ `max` |
| `exitCode` | Last Task exit code equals `equals` |
| `testsPass` | Last test command reported **failure** |
| `lintErrors` | Lint error count exceeds `max` (`0` = any error) |
| `regex` | `pattern` matches Task output (or diff) |
| `filesChanged` | Changed-file count / paths fall outside the window |

### LLM judge

Optional cheap-local rubric (`model` + `rubric`) returns:

- `continue` — keep walking
- `stop` — funnel onto `onTrigger` (typically pause)
- `escalate` — hand off via escalate routing

### Actions (`onTrigger`)

| Action | Behaviour |
| --- | --- |
| `continue` | Keep walking (judge `stop` still pauses so a stop cannot be ignored) |
| `pause` | Halt for a Human-style checkpoint |
| `notify` | Non-blocking toast/push, then continue |
| `alarm` | Blocking modal (+ optional sound), then pause |
| `escalate` | Route the next step to `escalateToExecutorId` |

## Starter templates

| Template | Shape |
| --- | --- |
| **Fix until green** | Task → Guard → Branch → LoopBack until tests/lint are green |
| **Card pipeline** | BoardSource → Task → Guard → Human → LoopBack across kanban stages |
| **Review loop** | Task → Human → Branch; reject / edit loops back, approve notifies |

Clone any of them from the Ouro empty state or the command palette (**New Ouro from template**). Edit prompts, stages, and guard specs in the inspector, **Save**, then **Start** the run.

## Safety defaults

Graph `defaults` (and Settings → Ouro) cap:

- max iterations
- token / cost budgets
- wall-clock (optional)
- default Task executor + guard-judge model

The live overlay shows node status, a budget meter, and a kill switch. Checkpoints and alarms are actionable from the overlay and the command palette.

## Agent MCP tools (`kleron_ouro_*`)

Any agent session with Kleron tools enabled (CLI MCP attach or in-process http-agentic) can author and operate loops through the shared `KLERON_TOOLS` registry — same names, schemas, and approval gating on every brand.

### Suggested flow

1. **Discover** — `kleron_ouro_list_loops` (compact summaries; prefer before `get_loop`)
2. **Read** — `kleron_ouro_get_loop({ loopId })` for the full graph
3. **Author** — `kleron_ouro_create_loop` / `kleron_ouro_update_loop` / `kleron_ouro_delete_loop` (approval required)
4. **Run** — `kleron_ouro_run_loop({ loopId })` returns a run id immediately; the runtime drives in the background
5. **Monitor** — `kleron_ouro_get_run` / `kleron_ouro_list_iterations` / `kleron_ouro_list_runs` (do not spam new runs)
6. **Gate** — at a Human/Guard/alarm pause, use `kleron_ouro_decide_run` (`approve` | `reject` | `edit-and-continue`). Soft `kleron_ouro_resume_run` cannot bypass a checkpoint.
7. **Control** — `kleron_ouro_pause_run`, `kleron_ouro_stop_run`, `kleron_ouro_kill_run`; delete history with `kleron_ouro_delete_run`

Reads are auto-allowed. Definition writes and run control require the normal Kleron permission UI (`agents.mcp.alwaysAllow` still applies). There is no streaming MCP subscription — poll with read tools; the renderer continues to receive live `loop:run-event` pushes.

### Minimal valid graph example

```json
{
  "name": "Review once",
  "id": "review-once",
  "entryNodeId": "task",
  "defaults": { "maxIterations": 1 },
  "nodes": [
    {
      "id": "task",
      "kind": "task",
      "position": { "x": 0, "y": 0 },
      "prompt": "Summarize the open PR risk.",
      "executorId": "local-agent"
    },
    {
      "id": "human",
      "kind": "human",
      "position": { "x": 240, "y": 0 },
      "prompt": "Approve the summary?"
    }
  ],
  "edges": [{ "id": "e1", "source": "task", "target": "human" }]
}
```

Create it with `kleron_ouro_create_loop`, start with `kleron_ouro_run_loop({ loopId: "review-once" })`, then `kleron_ouro_decide_run` when the run pauses on `human`.
