# /task-lifecycle

Orchestrate the full task lifecycle for one or more Notion Kanban cards — from start through signoff and review — in a single gated flow. Replaces manually running `/task-start`, `/task-signoff`, and `/task-review` in sequence.

## Usage

```
/task-lifecycle <card-url>              # Single card
/task-lifecycle <card-url1> <card-url2> # Multiple cards (processed sequentially)
/task-lifecycle                         # Resume — pick up in-review cards and finalize
```

## Gates

Each card must pass every gate before advancing. If a gate fails, stop and report — do not skip.

## Steps

### Phase 1: Start (per card)

1. **Load context** — Fetch the orchestration doc URL from `CLAUDE.md` Active Task Context via `mcp__notion__notion-fetch`. Fetch the card itself for task scope and acceptance criteria.

2. **Set status** — Update the card to **In Progress** via `mcp__notion__notion-update-page`. Write `~/.claude/active-task.json`:
   ```json
   {"title": "<card title>", "url": "<card url>", "project": "<dirname>"}
   ```

3. **Branch** — Create a branch following the convention in CLAUDE.md (e.g. `m1/<workstream>-<slug>`). If a branch already exists for this card, check it out.

### Phase 2: Implement

4. **Implement** — Work through the card spec. Commit after each logical unit using Conventional Commits (`type(scope): description`).

5. **Self-check before signoff** — Before proceeding to Phase 3, verify:
   - All acceptance criteria from the card are addressed
   - No uncommitted changes remain
   - No TODO/FIXME/HACK markers were left in new code

### Phase 3: Signoff (gate)

6. **Lint** — Run `npm run lint`. If errors, fix them and commit before proceeding.

7. **Typecheck** — Run `npm run typecheck`. If errors, fix them and commit before proceeding.

8. **Build** — Run `npm run build`. If errors, fix them and commit before proceeding.

9. **Clean working tree** — Run `git status`. If there are uncommitted changes, commit or stash them. The working tree must be clean.

10. **Spec compliance** — Re-read the card spec and cross-reference each acceptance criterion against the diff (`git diff main...HEAD`). Report:
    - Met criteria
    - Partially met criteria (explain gap)
    - Unmet criteria (explain why — blocked, out of scope, etc.)

    If any criterion is unmet and not explicitly deferred, stop and ask the user.

### Phase 4: Review

11. **Set status** — Update the card to **In Review** via `mcp__notion__notion-update-page`.

12. **Clear active task** — Delete `~/.claude/active-task.json`.

13. **Summary** — Report what was done:
    - Commits made (count + brief list)
    - Spec compliance table
    - Branch name and whether it was pushed

### Multi-card mode

When multiple card URLs are provided:
- Process each card through Phases 1–4 sequentially
- If any card fails a gate, report the failure and ask whether to continue with remaining cards or stop
- At the end, provide a summary table of all cards and their final status

### Resume mode (no arguments)

When invoked with no arguments:
- Check `~/.claude/active-task.json` for an in-progress task — if found, resume from Phase 2
- If no active task, search the Kanban board for cards in **In Progress** or **In Review** status
- For In Progress cards: resume implementation
- For In Review cards: verify signoff gates still pass (lint/typecheck/build), then confirm status

## Notes

- This skill does NOT run `/task-done` — that is post-merge only, run by the user
- This skill does NOT push or create PRs — use `/prep-pr` after review status is set
- If the orchestration doc or card URLs are not in CLAUDE.md and not provided, ask the user before starting
- Each gate (lint, typecheck, build, clean tree, spec compliance) is mandatory — do not skip any
- When fixing gate failures, create new commits rather than amending — the fix is its own logical unit
