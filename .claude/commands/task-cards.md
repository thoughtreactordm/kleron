---
description: Populate a Kanban database with task cards from a phases doc
arguments:
  - name: kanban_url
    description: "Notion URL of the Kanban database"
    required: true
  - name: phases_doc
    description: "Path to local phases markdown file (e.g. docs/m3/M3-PHASES.md)"
    required: true
  - name: milestone
    description: "Milestone identifier for Task ID prefix (e.g. M3)"
    required: true
---

## Populate Kanban with Task Cards

### Steps

1. **Read the phases doc** at `$ARGUMENTS.phases_doc` to extract every task card. For each card, capture: task name, phase, suggested agent, branch name, role, dependencies, scope bullets, files to modify, and done-when checklist.

2. **Fetch the Kanban database** via `mcp__notion__notion-fetch` using `$ARGUMENTS.kanban_url` to confirm the schema and get the database ID.

3. **Create all task cards** via `mcp__notion__notion-create-pages` in the Kanban database. For each card:
   - **Title**: Task name from phases doc
   - **Status**: Todo
   - **Phase**: Phase identifier (e.g. P1, P2)
   - **Agent**: Suggested agent from phases doc (Opus 4.6 or Sonnet 4.6)
   - **Branch**: Branch name from phases doc (e.g. m3/p1-sqlite-bootstrap)
   - **Role**: Role from phases doc (e.g. Lead, Support)
   - **Task ID**: `$ARGUMENTS.milestone-<sequential number>` (e.g. M3-01, M3-02)
   - **Page content** (body): structured as:
     - **Dependencies**: list from phases doc (or "None")
     - **Scope**: bullet list of deliverables
     - **Files to modify**: bullet list of file paths
     - **Done when**: checklist items

4. Batch card creation efficiently — create cards in parallel batches of 6-8 to avoid rate limits.

5. **Report** a summary table: Task | Phase | Agent | Branch | Task ID — for all created cards.
