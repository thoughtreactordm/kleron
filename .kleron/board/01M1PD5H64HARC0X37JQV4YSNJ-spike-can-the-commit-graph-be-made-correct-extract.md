---
taskId: 01M1PD5H64HARC0X37JQV4YSNJ
title: 'Spike: can the commit graph be made correct? Extract or cut'
status: in-review
priority: low
labels:
  - git
  - spike
workstream: WS19
workstreamId: WS19-17
dependsOn:
  - 01M1PD1YXPX1VSKPP2QK07FTMB
order: 5
created: '2026-09-04T14:29:07.395Z'
updated: '2026-09-28T20:15:07.402Z'
---
**Conditional card — run last in the workstream.** The outcome is genuinely allowed to be "delete it".

`GitGraph.vue` and `HistoryPane` were deleted in WS19-5 along with the Git panel's wide view, because extracting a graph whose layout is wrong just makes the wrongness bigger. `gitGraph.ts` and the `git:graphLog` IPC channel were left in the tree pending this card.

## Spike

Determine whether the graph's lane-assignment / parent-edge math can be made to accurately depict git history flow. Timebox it. The existing `git:graphLog` already returns parents and topo order, so the data is probably fine and the layout is the suspect.

## Then, one of two outcomes

**If yes** — extract into a dedicated **History panel** that can be docked wide or full-screen, where a graph actually has room to breathe. Costs a new panel id, a command palette entry and layout registration. It should end up better than it ever was in the wide pane, not merely relocated.

**If no** — delete `gitGraph.ts` and the `git:graphLog` channel and cut the feature. `GitRecentCommits` already covers commit history in the narrow panel, so nothing is left without a home.

Do not extract a graph that is still wrong.

## Verify

Either a docked History panel renders a history whose lanes and merges can be checked by eye against `git log --graph`, or the graph code is fully removed with no dead IPC left behind. `npm run lint && npm run typecheck`.

Spec §2, §10, §11 — `.kleron/wiki/spec-workspaces.md`
