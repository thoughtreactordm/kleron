---
title: Ouro loops
created: '2026-07-24T19:00:00.000Z'
updated: '2026-07-24T19:00:00.000Z'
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
