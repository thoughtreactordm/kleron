---
taskId: 01M808DE4FDFYSHJGHHBNR3NZK
title: 'Hard lines: pre-push hook and the self-modification gate'
status: in-review
priority: high
labels:
  - familiar
  - squad
  - p1
  - guardrails
workstream: WS37
workstreamId: WS37-3
dependsOn:
  - 01M808D7KKKS2MZSVYCGGMFRN5
effort: high
order: 1
created: '2026-11-21T23:52:38.796Z'
updated: '2026-11-22T02:03:11.673Z'
---
[[spec-familiar-squad]] §6.1 (R3, R17).

Enforce the two hard lines in the environment, where the agent can't argue with them.

## Do
- **Pre-push hook** installed in every squad worktree when it's created. It refuses:
  - any ref outside `refs/heads/<familiar>/*`, which includes main;
  - any force push or `--delete`.

  Git hooks fail closed, so this is the load-bearing control. The message tells the agent why, and that it should hand back instead.
- **Self-modification gate:** the per-run shell hooks (`cli-per-run-shell-hooks`) and the file-write gate refuse writes under:
  - `~/.kleron/familiars/`;
  - Kleron's `userData` (settings, DBs);
  - the app install.

  These hooks fail open on timeout. Note that in code, and keep the pre-push hook as the backstop for main.
- Reuse `policy/git.ts` and `policy/shell.ts` as parsers. Don't port tiers or classes.
- A short note in the first-run copy recommends GitHub branch protection on main.

## Done when
- In a squad worktree, a test push to main, to another Familiar's prefix, with `--force` and with `--delete` are all refused.
- A write to a domain file from a job is refused.
- Tests cover the hook script and the path gate.
