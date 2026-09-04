---
taskId: 01M1PD1YXPX1VSKPP2QK07FTMB
title: Git panel narrow-only + header toolbar
status: in-review
priority: high
labels:
  - git
  - panel
workstream: WS19
workstreamId: WS19-5
order: 4
created: '2026-09-04T14:27:10.389Z'
updated: '2026-09-04T16:42:16.569Z'
---
`VersionControlView.vue` is an `@container` with an `@md:` breakpoint splitting into two layouts. Delete the wide branch and everything that only rendered in it, and centralise operations into one toolbar.

## New layout, top to bottom

1. **Header toolbar** (one row)
   - Active repo name — a static label. Repo switching is the Picker's job.
   - Branch mini-picker slot (built in WS19-7)
   - Icon buttons: Pull · Push · Fetch · Refresh
   - Overflow `⋯`: Stash, Stash Pop, Discard All, Merge…, Rebase…
   - Ahead/behind badges absorbed from `GitBranchBar.vue`
2. Commit area (reworked in WS19-6)
3. Staged / Changes lists — `GitChangesList.vue` **unchanged**
4. Recent Commits — `GitRecentCommits.vue` **unchanged**

## Dies

The `@md:` wide pane · `GitBranchToolbar.vue` (Pull/Fetch/Merge/Rebase fold into the toolbar and overflow) · the `REMOTE` and `BRANCH` `UCollapsible` sections · `HistoryPane` · `GitGraph.vue`.

`gitGraph.ts` and the `git:graphLog` IPC channel **stay in the tree** — WS19-17 decides whether they get a new home or get deleted. `GitRecentCommits` already covers narrow-view history, so nothing is left homeless in the meantime.

## Verify

The panel renders identically at every width — no layout change across the old `@md` threshold. Every operation that lived in a collapsible is reachable from the toolbar or its overflow. `npm run lint && npm run typecheck`.

Spec §6 — `.kleron/wiki/spec-workspaces.md`
