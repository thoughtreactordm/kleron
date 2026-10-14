---
taskId: 01M4XSXTC3S9464FTHXA6Z1V9Z
title: 'Local board: gitignore for new projects + opt-in migration banner'
status: backlog
priority: high
labels:
  - kanban
  - pm-linking
  - git
  - 0.27.0
workstream: WS30
workstreamId: WS30-7
effort: medium
order: 162
created: '2026-10-14T18:13:52.641Z'
updated: '2026-10-14T18:13:52.641Z'
---
**Goal:** Kanban cards become developer-local microtasks that are not git-tracked. Spec: [[spec-kanban-upgrades]] decisions D1–D4.

### Scope
- **Local paths:** `.kleron/board/`, `.kleron/board.json`, `.kleron/workstreams.json`. **Stay tracked:** `wiki/`, `artifacts/`, `prose.json` (D2).
- **New projects:** when Kleron first creates `.kleron/` in a git repo, it appends the local paths to the repo `.gitignore` (idempotent, under a `# Kleron (local task state)` comment).
- **Existing projects with tracked board files:** a one-time, dismissible banner in the Kanban panel: "Make this board local". Accepting:
  1. Appends the `.gitignore` entries.
  2. Runs `git rm -r --cached` on the local paths **through the existing git service against the PM root**. Files stay on disk.
  3. Leaves the change **staged, not committed**, and the toast says so.
  Dismissal is remembered per project. Never auto-run (D3).
- Non-git folders: no banner, nothing to do.
- Docs: document that `git clean -xdf` / a fresh clone loses the local board (D4, accepted risk).
- Update the stale "git-tracked" assumptions: comments at `KanbanService.ts:4`, `kanban.ts:4-5`, `242`, and the [[project-management-layer]] wiki doc.

### Verify
- New git project → `.gitignore` gains the entries, and `git status` doesn't show board files.
- Existing tracked board → banner → accept → files still on disk, `git status` shows staged deletions + `.gitignore`, and the board works unchanged.
- Dismiss → the banner never returns for that project.
- Worktree agents still read and write the board (KanbanService resolves the PM root).
- `npm run lint && npm run typecheck`

### Lifecycle
0.27.0. Push → in-review. After merge, update the `kleron-pm-files-tracked` agent memory.
