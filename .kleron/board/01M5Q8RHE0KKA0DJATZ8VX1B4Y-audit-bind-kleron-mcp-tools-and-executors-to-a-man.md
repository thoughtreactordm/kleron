---
taskId: 01M5Q8RHE0KKA0DJATZ8VX1B4Y
title: 'Audit: bind Kleron MCP tools and executors to a mandate''s project root'
status: in-progress
priority: high
labels:
  - familiar
  - probe
  - architecture
workstream: WS31
workstreamId: WS31-4
effort: medium
order: 3
created: '2026-10-24T15:34:09.086Z'
updated: '2026-10-25T04:42:18.783Z'
---
**Goal:** List every place where a Familiar session would resolve "the project" from the project open in the window instead of from its mandate, and design the binding seam. Today a run for a project that isn't open would write to the wrong board. Spec: [[spec-familiar]] D16, §5.2.

### Scope
- Find every `getCurrentProjectPath()` call a Familiar session can reach:
  - `KLERON_TOOLS` handlers in `src/main/kleron-tools/` (`kanban.ts:82`, `chat.ts:218`, `conversation.ts:52`, wiki, artifacts, workspace, delegate).
  - `LocalAgentExecutor` (cwd).
  - `DelegateJobService` (cwd and tool confinement).
  - `TaskWorktreeService`.
  - `KanbanService` (its resolver is already injectable).
  - `WikiService`, `WorkstreamService`.
- Propose the seam:
  - Add `projectRoot` to `IssueSessionOpts` (`src/main/services/KleronMcpService.ts:80`) and to `ExecutionRequest`.
  - Tool handlers resolve `session.projectRoot ?? getCurrentProjectPath()`.
  - Add a test that a bound session writes to the bound project's board while a different project is open.
- Note the side effects: `kanban:changed` and other broadcasts for a project that isn't open in the window, and how this interacts with `ProjectClaimRegistry`.
- No production change in this card unless it's trivial; the change itself is a P1 card.

### Output
- Add a "Probe findings: project binding" section to [[spec-familiar]] with the file:line list, the proposed seam, and the call sites that need a test.

### Verify
- Findings are written into the spec and the user has reviewed them.

### Lifecycle / sign-off
Push → in-review.
