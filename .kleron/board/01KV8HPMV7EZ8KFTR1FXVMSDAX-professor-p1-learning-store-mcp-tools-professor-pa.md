---
taskId: 01KV8HPMV7EZ8KFTR1FXVMSDAX
title: Professor P1 — learning store + MCP tools + Professor panel
status: in-review
priority: high
labels:
  - professor
  - feature
  - mcp
  - persistence
workstream: WS5
workstreamId: WS5-1
effort: xhigh
order: 0
created: '2026-06-16T15:44:49.510Z'
updated: '2026-06-18T15:50:47.997Z'
---
**Agent:** _tbd_ (effort: xhigh) · Foundation: SQLite lesson store, Kleron MCP tools to record/retrieve, dedicated Professor panel.

**Goal:** Capture concepts/skills, agent-corrections, project-knowledge, and learning-goals into a durable SQLite store. Expose read/write via Kleron MCP (parallel to kanban/wiki). Surface lessons + pending approvals in a dedicated panel with a manual editor. SRS scheduling metadata present but unused in P1.

### Scope
- New migration `src/main/services/migrations/sql/00X_professor_lessons.sql` — `lessons` (id, projectId, type [concept|skill|correction|goal], title, content, source, priority, tags, srs [easiness, interval, nextReview], approvalStatus [pending|approved], timestamps). Follow existing migration patterns (`001_init.sql` etc.).
- `src/main/services/ProfessorService.ts` — CRUD; query by type/status/tags; approval workflow; serialize for panel + MCP.
- `src/main/services/KleronMcpService.ts` (tool registration area) — register `kleron_professor_record_lesson` (agent-captured, auto-pending), `kleron_professor_list_lessons`, `kleron_professor_read_lesson`, `kleron_professor_approve_lesson`, `kleron_professor_delete_lesson` (gated).
- `src/renderer/src/components/panels/ProfessorPanel.vue` — singleton panel (right, minWidth 360): Pending Approvals · Active Lessons (by type, count badges) · inline Lesson Editor. Reference WellbeingPanel/InsightsPanel.
- `src/shared/panels.ts` — add `professor` metadata (icon `i-lucide-graduation-cap`).
- `src/renderer/src/stores/professor.ts` — Pinia store (lessons, approval, selected, edit).

### Verify
- Agents call `record_lesson` → lessons appear pending; user approval flips status; persists across reload; type filter works; manual edit saves.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Foundation — blocks P2/P3/P4. Push → in-review. Context: [[pre-1-0-backlog-triage]].
