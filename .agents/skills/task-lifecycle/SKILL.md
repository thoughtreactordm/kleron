---
name: task-lifecycle
description: Run the Notion card task lifecycle used in this repo. Use when Codex needs to start a task from a Kanban card, implement against the orchestration doc, run signoff, move the card to In Review, or mark it Done after merge. Also use when the user refers to `/task-start`, `/task-signoff`, `/task-review`, `/task-done`, or the repo's `/task-lifecycle` flow.
---

# Task Lifecycle

## Required Context

- Read `CLAUDE.md` in the current working directory.
- Use `## Active Task Context` for the phase name, orchestration doc URL, Kanban URL, and branch convention.
- If the target card URL is not provided and cannot be inferred from `.claude/active-task.json`, ask before proceeding.
- Fetch the orchestration doc before implementation. Treat it as the architectural authority for the active phase.

## Routing

- If the user asks to start or resume a task, run the Start mode.
- If the user asks to validate or sign off completed work, run the Signoff mode.
- If the user asks to move a task to review, run the Review mode.
- If the user asks to mark a merged task done, run the Done mode.
- If the user asks for the full lifecycle, execute the relevant modes in order without skipping gates.

## Compatibility Files

- Keep `.claude/active-task.json` updated while a task is active:

```json
{"title":"<card title>","url":"<card url>","project":"<repo dir name>"}
```

- Keep `.claude/signoff-passed` present only after a PASS verdict for the current task. Remove or overwrite it when a new task starts or signoff fails.
- If `.claude/parallel-tasks.md` tracks the card, update that row as the task moves through the lifecycle.

## Start Mode

1. Fetch the card with `mcp__notion__notion-fetch`.
2. Extract the title, spec, acceptance criteria, status, and branch property.
3. Create or check out the task branch. If the card lacks a branch, derive one from the branch convention in `CLAUDE.md`.
4. Set the card status to `In Progress` with `mcp__notion__notion-update-page`.
5. Write `.claude/active-task.json`.
6. Clear `.claude/signoff-passed`.
7. Summarize the scope before implementation. Do not skip the summary and jump straight into edits.

## Implementation Mode

- Work through the card spec, not just the title.
- Commit after each logical unit using Conventional Commits.
- Keep the working tree understandable. Do not mix unrelated cleanup into the task unless the card or orchestration doc justifies it.

## Signoff Mode

1. Fetch the current card and extract every discrete requirement and acceptance criterion.
2. Cross-reference each requirement against the codebase and cite specific file paths and line numbers.
3. Run `git status --short` and flag any task-scope uncommitted changes.
4. When working inside Kleron on a project with `.kleron/checks.json`, defer full lint, typecheck, and test runs to Kleron's automatic `In Review` Checks. Outside Kleron or when `.kleron/checks.json` is absent:
   - Run `npm run lint` if the script exists.
   - Run `npm run typecheck` if the script exists.
   - Run `npm run build` or `npm run compile` if either script exists.
7. Only return `PASS` when:
   - requirements are covered,
   - the working tree is clean or remaining changes are explicitly out of scope,
   - all available validation commands pass.
8. On `PASS`, write `.claude/signoff-passed`.
9. On `FAIL`, do not move the card to review.

Report signoff in a compact structure:

```markdown
## Sign-off Report

### Requirements
- PASS/FAIL - requirement with file references

### Uncommitted Changes
- clear or file list

### Lint
- PASS/FAIL - short summary

### Typecheck
- PASS/FAIL - short summary

### Build
- PASS/FAIL - short summary

### Verdict
- PASS/FAIL
```

## Review Mode

- Require a prior PASS signoff for the current task.
- Generate or update `docs/pulls/<slug>.md`.
- Match the recent `m1-*` and `m2-*` pull-doc format already in `docs/pulls/`: heading, branch/card/phase metadata, `## Summary`, `## Files Changed`, and `## Test Plan`.
- Use the current branch, the actual diff, and the card acceptance criteria to populate the document. Do not invent summary bullets from memory.
- Set the card status to `In Review`.
- Update `.claude/parallel-tasks.md` from `in-progress` to `in-review` if applicable.
- Clear `.claude/active-task.json` after the review handoff is complete.

## Done Mode

- Only run after merge or explicit user confirmation.
- Fetch the card first and warn if it is not already `In Review`.
- Set the card status to `Done`.
- Remove the card row from `.claude/parallel-tasks.md`. If the table becomes empty, delete the file.

## Guardrails

- Do not skip signoff to update review status.
- Do not smooth over unmet acceptance criteria. Report the gap explicitly.
- Prefer the repo's existing pull-doc shapes over inventing a new template.
- When the orchestration doc and implementation diverge, surface the discrepancy and ask rather than silently choosing one.
