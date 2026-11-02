---
taskId: 01M6EFNBERY3JZJPH57WXAG3XC
title: Upgrade simple-git 3 → 4
status: in-review
priority: medium
labels:
  - git
  - deps
workstream: WS33
workstreamId: WS33-5
order: 0
created: '2026-11-02T15:57:16.628Z'
updated: '2026-11-02T19:16:58.506Z'
---
## Why

simple-git 3.36.0 has critical and high advisories with no 3.x fix:
- The unsafe-operation guard doesn't block trailer command configuration (GHSA-x6jw-m9v5-85vh)
- Command execution through unblocked git config includes (GHSA-g4wm-2vf7-vfgr)
- Guard bypass via long-option abbreviation `--receive-p` / `--exe` (GHSA-858h-whjf-mvg5)
- `VISUAL` missing from unsafe-editor detection in `@simple-git/argv-parser` (GHSA-v5rq-49vh-5v5c)

Real exposure is low. `src/main/git/gitService.ts` runs fixed commands on the user's own repos, and the only config passed is `core.autocrlf=false` / `core.quotepath=false`. These guards matter when arguments come from somewhere untrusted. Worth closing anyway, since agents work in these repos.

## Scope

- Read the simple-git 4.0 changelog (ESM/CJS packaging, Node floor, removed or renamed APIs, option shape changes).
- Bump to `^4.0.2`, then fix the call sites behind the git IPC channels and anything else that imports `simple-git` (grep `src/main`).
- Check whether any path passes user- or agent-supplied strings straight into raw/custom args. If so, confirm the 4.x guard now covers them.
- Smoke test the Git panel: status, diff, stage/unstage, commit, branch switch, worktrees (WS19 active-repo re-pointing).

## Done when

Lint, typecheck and tests are green, and `npm audit` shows no simple-git findings.
