---
name: task-parallel
description: Track multiple Notion tasks for parallel development. Use when Codex needs to mark several cards In Progress together, maintain `.claude/parallel-tasks.md`, and suggest branch or worktree commands without immediately implementing every task. Also use when the user refers to `/task-parallel`.
---

# Task Parallel

## Purpose

Use this skill to stage parallel work safely without jumping straight into implementation.

## Flow

1. Read `CLAUDE.md` and fetch the orchestration doc once.
2. Fetch each provided card.
3. Extract the card title, branch, acceptance criteria, and current status.
4. Set each card status to `In Progress`.
5. Upsert `.claude/parallel-tasks.md` as the shared source of truth with this table shape:

```markdown
# Parallel Tasks

| Status | Card | Branch | Title |
|--------|------|--------|-------|
| in-progress | [link](...) | `branch-name` | Card title |
```

## Output

- Summarize all tracked cards in a single table.
- Suggest both:
  - `git worktree add` commands for true parallelism,
  - `git checkout` commands for sequential switching.
- Do not automatically check out or create every branch unless the user explicitly asks.

## Ongoing Rules

- Update rows to `in-review` when review handoff happens.
- Remove rows when tasks are done.
- If only one task needs isolation and immediate implementation, prefer the `task-worktree` skill instead.
