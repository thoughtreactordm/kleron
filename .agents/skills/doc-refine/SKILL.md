---
name: doc-refine
description: Reconcile `CLAUDE.md` and the phase orchestration docs with what was actually built. Use at the end of a phase or workstream to prune stale instructions, propose documentation updates, and capture actual implementation decisions without auto-applying them. Also use when the user refers to `/doc-refine`.
---

# Doc Refine

## Purpose

Use this skill after a phase or workstream, not in the middle of active implementation.

## Inputs

- `CLAUDE.md`
- any repo-local agent docs that materially affect workflow
- the active orchestration doc URL from `CLAUDE.md`
- recent git history for the phase or workstream

## Flow

1. Read `CLAUDE.md` and any adjacent workflow docs that govern the repo.
2. Fetch the orchestration doc with `mcp__notion__notion-fetch`.
3. Review the relevant git history and summarize the workstreams that actually shipped.
4. Compare plan vs. actual:
   - deferred items,
   - descoped items,
   - additions,
   - conventions that emerged during implementation.
5. Propose `CLAUDE.md` updates as a diff or clear before/after text.
6. Propose Notion orchestration updates, including an `Actuals` section when useful.

## Guardrails

- Do not auto-apply documentation changes without user confirmation.
- Do not rewrite history to make the original plan look correct. Capture the actual divergence.
- Prefer pruning stale sections over adding more permanent sprawl.
