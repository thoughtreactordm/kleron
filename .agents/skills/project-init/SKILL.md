---
name: project-init
description: Scaffold or update the `## Active Task Context` block in a project's `CLAUDE.md`. Use at project kickoff, phase rollover, or whenever the Notion orchestration doc, Kanban URL, phase label, or branch conventions for task work need to be refreshed.
---

# Project Init

## Goal

Keep `CLAUDE.md` ready for the task workflow skills by ensuring the active project context is explicit and current.

## Flow

1. Check whether `CLAUDE.md` exists in the current working directory.
2. If it exists, inspect whether an `## Active Task Context` section already exists.
3. If a section exists, show the current contents and ask whether to update or abort.
4. Gather:
   - phase name/number,
   - orchestration doc URL,
   - Kanban URL,
   - branch convention,
   - any project-specific workflow notes that belong in the context block.
5. Insert or update the block in `CLAUDE.md`.

Use this structure unless the repo already has a clearly better local variant:

```markdown
## Active Task Context

- **Phase**: <phase>
- **Orchestration doc**: <url>
- **Kanban**: <url>
- **Branch convention**: <branch pattern>
```

## Placement

- If `CLAUDE.md` already has a workflow section, place the Active Task Context block before it when practical.
- Otherwise append the block near the end, preserving existing content.

## Output

- Report the file path changed.
- Show the inserted or updated block.
- Do not fabricate URLs or phase names if the user has not provided them.
