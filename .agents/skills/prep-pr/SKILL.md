---
name: prep-pr
description: Draft or update a pull-request document from the current branch, Notion task card, and orchestration context. Use when Codex needs to prepare `docs/pulls/*` output, summarize a task branch for review, compare a diff against acceptance criteria, or replicate the repo's `/prep-pr` workflow.
---

# Prep PR

## Inputs

- Prefer an explicit card URL.
- If no card URL is given, check `.claude/active-task.json`.
- Read `CLAUDE.md` for the orchestration doc URL and active phase.
- Use the current branch unless the user specifies another comparison target.

## Gather Context

Collect these in parallel when practical:

- `git log main..HEAD --oneline`
- `git diff main...HEAD --stat`
- `git diff main...HEAD --name-only`
- the full `git diff main...HEAD`
- the Notion card via `mcp__notion__notion-fetch`
- the orchestration doc via `mcp__notion__notion-fetch`

If the card links to a parent workstream or supporting spec, fetch that too.

## Analyze the Diff

- Group changes by process boundary when useful: `src/main`, `src/preload`, `src/renderer`, `src/shared`.
- Call out IPC changes, schema/settings changes, type changes, and deleted files explicitly.
- Compare the actual diff to the acceptance criteria:
  - `Met`
  - `Partial`
  - `Not addressed`
- Classify unexpected work as supporting work, scope creep, or opportunistic cleanup.

## Output

- Save the PR document under `docs/pulls/`.
- Match the recent repo format before writing. Use a nearby `m1-*` or `m2-*` file as the shape reference.
- Default sections:
  - title
  - branch/card/phase metadata
  - `## Summary`
  - `## Files Changed`
  - `## Test Plan`

If a stronger local precedent exists for the current milestone, follow that instead of forcing a generic template.

## Review Standard

- Tie every summary bullet back to the diff or the card.
- Flag acceptance-criteria gaps instead of burying them.
- Keep the test plan concrete and task-specific.
- Only run `gh pr create` if the user explicitly asks to open the PR.
