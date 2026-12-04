---
taskId: 01M8JR0V6PHV6F751NPCSYF47A
title: Agent Planning column (board v4) + `agent-planning` squad trigger
status: in-review
priority: high
labels:
  - v1
  - planning
  - squad
workstream: WS43
workstreamId: WS43-6
dependsOn:
  - 01M8JR00RE2FBN81G9YSCPY8AH
order: 4
created: '2026-11-29T04:11:43.188Z'
updated: '2026-12-03T23:26:28.604Z'
---
Spec: [[spec-spec-to-ship]] §v1 B-lite, Column and Trigger (K8, K13, K14, K50).

Add the Agent Planning column and the squad trigger that picks it up.

- Add `agent-planning` ("Agent Planning") to `DEFAULT_KANBAN_COLUMNS`, between Backlog and To Do. Bump `KANBAN_BOARD_VERSION` to 4, with a one-time migration that inserts it into existing boards, the way v3 added Agent To Do.
- Add `agent-planning` to `SQUAD_EVENT_TRIGGERS` (`src/shared/familiar/squad.ts`), with the trigger words for briefs.
- Cid's built-in (`builtIns.ts`) gains `agent-planning`.
- Squad settings tab: a per-Familiar "Takes planning cards" toggle that adds or removes the trigger in that domain file.
- Routing: extend `SquadRouting` so `agent-planning` cards go to Familiars holding the trigger. Jev picks among several, a lone holder claims, and a drag onto a tile overrides (R9, R10). The job's prompt is the planning prompt (WS43-12 owns its text).
- Trigger columns are a general concept (K18). Name the trigger after the column id.

Touches shared types and the board schema, so it serialises with WS43-1, WS43-8 and WS43-3.
