# /prep-pr

Generate a pull request description by combining Notion task card context, git diff analysis, and spec comparison. Designed for the Notion-driven workflow where cards reference workstream specs and orchestration docs.

## Usage

```
/prep-pr                     # Auto-detect current branch and active task
/prep-pr <card-url>          # Use a specific Notion card for context
```

## Steps

1. **Gather context** — Collect information from three sources in parallel:

   ### Git Context
   - Run `git log main..HEAD --oneline` to get all commits on this branch
   - Run `git diff main...HEAD --stat` to get a file-change summary
   - Run `git diff main...HEAD` to get the full diff
   - Identify the base branch (default: `main`)
   - Count commits, files changed, insertions, deletions

   ### Notion Card Context
   - If a card URL was provided, use it. Otherwise:
     - Check `~/.claude/active-task.json` for the active task URL
     - If neither exists, ask the user for the card URL
   - Fetch the card via `mcp__notion__notion-fetch` and extract:
     - Card title
     - Card description / acceptance criteria
     - Status (should be In Progress or In Review)
     - Parent workstream spec URL (if linked)
   - If a parent workstream spec is linked, fetch it for architectural context

   ### Orchestration Doc Context
   - Read the orchestration doc URL from `CLAUDE.md` Active Task Context section
   - Fetch via `mcp__notion__notion-fetch` for cross-cutting decisions that may be relevant

2. **Analyze the diff** — Categorize changes:
   - **New files**: What was added and why
   - **Modified files**: What changed and the intent
   - **Deleted files**: What was removed and why
   - **Process boundaries touched**: main, preload, renderer, shared
   - **IPC changes**: Any new or modified channels
   - **Settings changes**: Any new keys in schema.ts
   - **Type changes**: Any interface/type modifications in shared/

3. **Compare against spec** — Cross-reference the diff with the card's acceptance criteria:
   - For each acceptance criterion, determine: fully met, partially met, or not addressed
   - For changes NOT in the spec, classify as: necessary supporting work, scope creep, or tech debt fix
   - Flag any acceptance criteria that appear unmet

4. **Draft the PR** — Generate a structured PR description:

   ```markdown
   ## Summary

   <1-3 sentence overview of what this PR accomplishes, tied to the task card>

   **Task**: [Card Title](card-url)
   **Workstream**: <workstream name if applicable>

   ## Changes

   ### <Category 1> (e.g. "IPC Layer", "UI Components", "Settings")

   - Bullet describing specific change and why
   - ...

   ### <Category 2>

   - ...

   ## Spec Compliance

   | Acceptance Criterion  | Status                        |
   | --------------------- | ----------------------------- |
   | <criterion from card> | Met / Partial / Not addressed |
   | ...                   | ...                           |

   ## Files Changed

   <grouped by process boundary>

   **Main process** (`src/main/`):

   - `file.ts` — what changed

   **Renderer** (`src/renderer/`):

   - `Component.vue` — what changed

   **Shared** (`src/shared/`):

   - `types.ts` — what changed

   ## Test Plan

   - [ ] <specific manual test step based on what changed>
   - [ ] <another test step>
   - [ ] Typecheck passes (`npm run typecheck`)
   - [ ] Lint passes (`npm run lint`)
   - [ ] App starts and basic navigation works

   ---

   Generated with [Claude Code](https://claude.com/claude-code)
   ```

5. **Present for review** — Show the drafted PR to the user. Ask:
   - Does the summary accurately reflect the work?
   - Any changes to add to the test plan?
   - Ready to create the PR, or edit first?

6. **Create the PR** (if user approves) — Use `gh pr create`:
   - Title: Short imperative summary (under 70 chars)
   - Body: The drafted description above
   - Base: `main` (or user-specified)
   - Push the branch if not already pushed

## Notes

- This skill complements but does NOT replace `/task-signoff` — signoff validates build/lint/spec, this skill generates the PR artifact
- The Notion card status should already be "In Progress" or "In Review" when this runs
- If the orchestration doc or card URLs are not available, the skill still works — it just generates from git context alone with reduced spec compliance coverage
- For Phase 3 multi-workstream PRs, reference the parent workstream spec to give reviewers architectural context
- Keep the PR title short and descriptive — details go in the body
- The test plan should be specific to what changed, not generic boilerplate
