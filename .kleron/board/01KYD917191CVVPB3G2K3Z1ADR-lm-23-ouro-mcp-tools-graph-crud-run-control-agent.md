---
taskId: 01KYD917191CVVPB3G2K3Z1ADR
title: 'LM-23 · Ouro MCP tools — graph CRUD, run control & agent parity'
status: in-progress
priority: high
labels:
  - mcp
  - ouro
  - integration
  - agents
  - runtime
workstream: WS13
workstreamId: WS13-23
dependsOn:
  - 01KXXP82YB28FZW8G9W0TY6E9J
  - 01KXXP88B06SWH0G6J4XCD1R9F
  - 01KXXP9RDFD50Q9QRQV3088CA9
  - 01KXXPAXBN4E8DBH4W8J1Z1BCB
effort: high
order: 1
created: '2026-07-25T18:36:36.264Z'
updated: '2026-07-25T19:30:29.549Z'
---
**Phase 8 — Agent integration. Expose the complete Ouro authoring and run lifecycle through Kleron's shared tool registry so every agent with Kleron MCP/tool access can operate loops.**

## Intent

Agents can currently operate kanban, wiki, preview, workstreams, Professor, and delegates through Kleron tools, but Ouro is renderer/IPC-only. Add a first-class `kleron_ouro_*` surface for discovering and reading loop definitions, creating/editing them, inspecting run history, and controlling live runs.

The tool implementations must live in the shared `KLERON_TOOLS` registry. This is the parity seam used by both:

- ephemeral Kleron MCP sessions attached to Claude, Codex, and Cursor agents; and
- the in-process HTTP-agentic dispatcher/catalog used by Ollama, OpenRouter, Kimi, and any later adapter with Kleron tool access.

Do not add brand-specific implementations.

## Tool contract

### Read tools — auto-allowed

- `kleron_ouro_list_loops()` — compact summaries (`id`, `name`, `description`, node/edge counts, defaults, timestamps); do not dump every graph body into context.
- `kleron_ouro_get_loop({ loopId })` — full `LoopGraph`, including nodes, edges, defaults, and entry node.
- `kleron_ouro_list_runs({ loopId?, status? })` — compact persisted run summaries, newest first; `loopId` maps to the service's `graphId`.
- `kleron_ouro_get_run({ runId })` — one persisted `LoopRun` without its potentially large trace.
- `kleron_ouro_list_iterations({ runId })` — ordered `IterationRecord[]` for trace/debug/history inspection.

### Definition mutations — user approval required

- `kleron_ouro_create_loop(LoopGraphCreate)` — create `.kleron/loops/<id>.ouro.json` through `LoopGraphService`; accept the full typed graph payload, not only an empty shell.
- `kleron_ouro_update_loop({ loopId, ...LoopGraphUpdate })` — patch metadata/defaults and replace nodes/edges when supplied; preserve the graph's immutable id and the service's idempotent no-op-write behavior.
- `kleron_ouro_delete_loop({ loopId })` — delete a definition only; return `{ deleted }`. Existing persisted run rows are not implicitly deleted.

### Run lifecycle — user approval required

- `kleron_ouro_run_loop({ loopId, activeNodeId? })` — validate the graph exists, create a run, start it, return the started run immediately, and drive `OuroRuntime` in the background. A background pump failure must persist/emit `run-failed`; the MCP request must not remain blocked for the duration of the loop.
- `kleron_ouro_pause_run({ runId, reason? })`
- `kleron_ouro_resume_run({ runId })` — use runtime resume semantics; a paused checkpoint must still require `decide`, not bypass the gate.
- `kleron_ouro_decide_run({ runId, decision, editedText?, note? })` — approve/reject/edit-and-continue with the existing `CheckpointDecisionInput` rules.
- `kleron_ouro_stop_run({ runId })` — graceful stop.
- `kleron_ouro_kill_run({ runId })` — abort the active executor/runtime and persist `killed`.
- `kleron_ouro_delete_run({ runId })` — delete persisted run history only after approval.

All write/control descriptions must say they require approval and must use the existing `gateOr`/interaction-broker path so `agents.mcp.alwaysAllow` and the normal permission UI keep working. Reads remain ungated beyond ordinary Kleron-tool availability.

## Schema and validation

- Define reusable Zod schemas for the complete v1 Ouro contract: every node discriminator (`task`, `guard`, `branch`, `loop-back`, `board-source`, `human`, `notify`), edges, graph defaults, guard predicates/actions, checkpoint decisions, positions, executor/effort fields, and create/update inputs.
- Keep these schemas beside the shared Kleron tool registry or in a focused helper imported by it; do not create a second runtime data model that can drift from `src/shared/loop`.
- Tool errors must be concise and actionable for: no project open, unknown loop/run, invalid graph shape, invalid lifecycle transition, missing edited text for edit-and-continue, and checkpoint-vs-resume misuse.
- JSON results use the existing `textResult`/`ToolResult` convention and never throw across the tool boundary.

## Lifecycle reuse

The MCP path must match `src/main/ipc/loopHandlers.ts` exactly for event emission and runtime behavior. Extract a small main-process Ouro lifecycle/controller helper if needed so IPC and MCP do not duplicate create/start/background-drive/failure logic. Tool handlers call the same `loopGraphService`, `loopRunService`, and `getOuroRuntime()` production singletons; they must resolve against Kleron's open project root, never an agent/worktree cwd.

## Documentation / discoverability

- Add a concise Ouro MCP section to `.kleron/wiki/ouro.md` listing the read → author → run → inspect flow and at least one small valid graph example.
- Tool descriptions should steer agents toward `list_loops` before `get_loop`, `decide_run` at checkpoint gates, and `get_run`/`list_iterations` for non-blocking monitoring rather than repeatedly starting runs.

## Tests

Add focused tests around the shared registry/dispatcher and extracted lifecycle helper:

1. Read tools return summaries/full graphs/run traces and require no decision.
2. Create/update/delete and every run mutation request approval; denial changes no state.
3. Create + update round-trip all supported node kinds and leaves an unchanged graph byte-stable.
4. `run_loop` returns promptly while runtime drive continues; completion/failure is queryable afterward.
5. Resume cannot bypass a Human/Guard checkpoint; `decide_run` resumes it.
6. Kill cancels an active run; terminal-state and unknown-id errors are returned as tool errors.
7. Registry gating exposes the same Ouro family through MCP-backed CLI sessions and the HTTP-agentic catalog/dispatcher, with no brand-specific omissions.
8. Existing Ouro IPC behavior and all current Kleron tools remain green.

## Acceptance criteria

- From any agent session with Kleron tools enabled, the agent can list and read existing Ouro graphs and persisted run/iteration state.
- With normal Kleron approval prompts, the agent can create a valid graph containing any supported v1 node, edit it, and delete it.
- With approval, the agent can start a graph, receive a run id without waiting for completion, monitor it through reads, pause/resume it, answer checkpoints, stop/kill it, and delete its history.
- The same tool names, schemas, results, permissions, and lifecycle behavior are available to MCP-attached CLI agents and in-process HTTP-agentic adapters through `KLERON_TOOLS`.
- Graph writes remain project-root-confined, atomic, git-tracked, and idempotent; run state remains in the existing SQLite store.
- `npm run lint`, `npm run typecheck`, and focused Vitest coverage pass.

## Non-goals

- No new scheduler/cron behavior (LM-22 remains backlog).
- No arbitrary file execution or general UI-driving tools.
- No streaming MCP subscription: agents monitor with read tools; renderer live events continue on `loop:run-event`.
- No new graph schema version or executor implementation.
