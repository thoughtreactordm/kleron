---
description: Create a Notion orchestration doc and Kanban database for a milestone
arguments:
  - name: milestone
    description: "Milestone identifier (e.g. M3)"
    required: true
  - name: parent_page_url
    description: "Notion URL of the parent page (e.g. Pivot Strategic Direction)"
    required: true
  - name: phases_doc
    description: "Path to local phases markdown file (e.g. docs/m3/M3-PHASES.md)"
    required: true
---

## Create Milestone Orchestration Doc + Kanban

### Steps

1. **Read the phases doc** at `$ARGUMENTS.phases_doc` to extract: milestone name, overview, locked decisions, dependency graph, phase summaries, phase details, and key files.

2. **Fetch the parent page** via `mcp__notion__notion-fetch` using `$ARGUMENTS.parent_page_url` to understand existing structure and milestone table.

3. **Fetch existing orchestration docs** (M1, M2, M2.5) linked from the parent page to use as format reference — match their heading structure, table format, and tone.

4. **Create the orchestration plan page** via `mcp__notion__notion-create-pages` as a child of the parent page:
   - Title: `$ARGUMENTS.milestone — <Milestone Name> — Orchestration Plan`
   - Sections: Overview, Locked Decisions, Dependency Graph (phase → phase arrows), Phase Summary (table with Phase / Name / Cards / Serial? / Notes), Phase Details (one H2 per phase with card bullets), Key Files (table), Kanban link (placeholder until step 5)
   - Content derived entirely from the phases doc — do not invent scope

5. **Create the Kanban database** via `mcp__notion__notion-create-database` as a child of the parent page:
   - Title: `$ARGUMENTS.milestone <Milestone Name> Kanban`
   - Properties: Task (title), Status (select: Todo/In Progress/In Review/Done), Phase (select: one per phase from phases doc), Agent (select: Opus 4.6/Sonnet 4.6), Branch (rich_text), Role (rich_text), Task ID (rich_text, prefix $ARGUMENTS.milestone-)
   - Do NOT create cards yet — use /task-cards for that

6. **Update the orchestration doc** with the Kanban database URL.

7. **Update the parent page** milestone table: set $ARGUMENTS.milestone status to Active, link the orchestration doc and Kanban.

8. **Update CLAUDE.md** Active Task Context section with the orchestration doc URL and Kanban URL.

9. **Report** the created page URLs and a summary of what was set up.
