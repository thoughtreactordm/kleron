---
taskId: 01M78R81N38GZK7XBX3TJQ4346
title: 'Hub right column: Vivi feed and Needs-you scaffold'
status: todo
priority: medium
labels:
  - p1
workstream: WS35
workstreamId: WS35-4
dependsOn:
  - 01M78R7N2280FYERKW5A04XJ0S
order: 65
created: '2026-11-12T20:47:33.026Z'
updated: '2026-11-12T20:47:33.026Z'
---
Spec: [[spec-hub]] (H7, Layout). Mockups: `docs/plans/hub-layouts/` (E's inbox).

The Hub's right column.

## Scope
- **Vivi**: reuse the existing Familiar feed components (not forked), with "Tell Vivi…" pinned at the bottom. The familiar is not gendered: say "Vivi" or "it" in all copy.
- **Needs you** section on top. The cross-space feed is P3, so in P1 the section is driven only by the current space's open attention items (permission prompts, `ask_user`, Familiar approvals) from existing stores. Hide it when that list is empty. Shape its props around a list of `{ spaceId, kind, createdAt, … }` items so P3 only swaps the source.
- The peek (H7, swapping the column when a space card is selected) is P2. Leave it out.
- When Familiar is disabled, or the mode hides it, the column shows only Needs you, or collapses entirely if that is empty too.

## Done when
- The feed, replies and Tell Vivi behave the same as in their current home.
- Lint and typecheck pass.
