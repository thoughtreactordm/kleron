---
taskId: 01M8JR1SEJWYXZK5GSNYH9M6Y5
title: '`kleron_run_checks` tool + run chip + read-only log tab + palette command'
status: in-review
priority: medium
labels:
  - v1
  - local-ci
  - ui
workstream: WS43
workstreamId: WS43-11
dependsOn:
  - 01M8JR1E19VWMN1AK594Z8WB6F
order: 2
created: '2026-11-29T04:12:14.160Z'
updated: '2026-12-04T20:12:29.800Z'
---
Spec: [[spec-spec-to-ship]] §v1 F, `kleron_run_checks` and UI (K26, K27).

Let any agent or the owner run the checks on demand, and see their state at a glance.

- MCP tool `kleron_run_checks({ checks?: string[], stage?: 'verify' })`: runs in the caller's worktree (or the checkout) and returns only the digest plus pass or fail per check. Never raw output.
- Run chip (`UBadge`: running, pass, fail) on the kanban card and in the bottom bar for the active worktree. Clicking it opens that run's live or finished log in a read-only Terminal tab (K27). It is not a pty, only a log view.
- Command palette entry "Run checks", with a shortcut per the standing policy.
- Gate `kleron_run_checks` and the chip on checks.json existing. Point the tool's description at the digest-only contract, so agents stop running test suites in their own shell.
