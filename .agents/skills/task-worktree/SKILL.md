---
name: task-worktree
description: Set up a Notion task in an isolated git worktree. Use when Codex needs to fetch a task card, mark it In Progress, derive or use its branch, create a dedicated worktree, and prepare parallel-safe implementation. Also use when the user refers to `/task-worktree`.
---

# Task Worktree

## Required Context

- Read `CLAUDE.md` and the `## Active Task Context` block first.
- Fetch the orchestration doc before touching git state.
- Ask for the target card URL if it was not supplied.

## Setup Flow

1. Fetch the card with `mcp__notion__notion-fetch`.
2. Extract the title, spec, acceptance criteria, task ID if present, dependencies, priority, status, and branch property.
3. Determine the branch name:
   - use the card's `Branch` property when present,
   - otherwise derive it from the branch convention in `CLAUDE.md`.
4. Set the card status to `In Progress`.
5. Upsert the task row in `.claude/parallel-tasks.md`.
6. Create the worktree at `../<repo-name>-<branch-slug>`:
   - if the branch exists, use `git worktree add <path> <branch>`,
   - otherwise use `git worktree add -b <branch> <path>`.
7. Confirm the worktree with `git worktree list`.

## Handoff

- Stop after setup unless the user explicitly asks to begin implementation.
- Once implementation starts, run all file reads, writes, tests, and git commands in the worktree path, not the main repo.
- If the repo already has parallel work in flight, surface overlap risks before coding. In this repo, shared-file hotspots include:
  - `src/main/ipc/`
  - `src/shared/`
  - `src/preload/`
  - `src/shared/settings/schema.ts`
  - settings wiring and registration code

## Output Format

Return a compact setup summary with:

- card title and URL
- phase
- branch
- worktree path
- status update confirmation
- acceptance criteria
- dependencies

End with a clear note that implementation has not started yet unless the user explicitly requested it.
