---
taskId: 01M66WQC0PT0F9TF9JXDMP9791
title: New GitHub issues and external PRs open a triage request
status: in-review
priority: medium
labels:
  - familiar
  - p3
workstream: WS31
workstreamId: WS31-78
dependsOn:
  - 01M66WPYQBWHT04VZ3YDZX5VF6
effort: medium
order: 42
created: '2026-10-30T17:11:38.771Z'
updated: '2026-10-31T00:49:29.293Z'
---
Spec: [[spec-familiar-p3]] §4.4 (`gh-inbound`).

## Change
- The `gh-inbound` source polls the access's GitHub repo (from the project's remote) for issues and PRs opened since its cursor, with `gh api` and ETags. Familiar's own PRs and your own issues are skipped (author = the `gh` user).
- Each new item opens a request (`kind: 'issue-opened' | 'pr-opened'`, key `<repo>#<n>`) with title, author, labels and the body fenced untrusted.
- The supervisor's ask: summarize, say what it touches, suggest labels, and propose cards. Cutting triage cards on the board is `pm-write` (auto + report). Labelling or commenting on GitHub is `comment` (ask).
- Several items in one poll fold into one request when there are more than three.

## Acceptance
- Opening an issue on a test repo yields one triage request with suggested cards; nothing is posted to GitHub without an approval.
- Lint, typecheck and tests pass.
