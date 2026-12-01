---
taskId: 01M8R2Q60QQFBZCKBT1X4EZBY8
title: >-
  Shared IconButton wrapper + migrate ~60 unnamed icon buttons + 24px compact
  hit targets
status: backlog
priority: high
labels:
  - hardening
  - a11y
workstream: WS49
workstreamId: WS49-2
order: 81
created: '2026-12-01T05:54:53.077Z'
updated: '2026-12-01T05:54:53.077Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream D → D2, bullets 1 and 4 (placeholder `A11Y-2`, decision D8). Folds in [[accessibility-audit-2026-11]] #2 and #12.

## Scope
- Build a shared `IconButton.vue` on `UButton`. Its `label: string` prop is **required** and renders both `aria-label` and `<UTooltip :text="label">`. Everything else passes through to `UButton`.
- Migrate all **57–63 unnamed icon-only buttons**, including `TopMenu.vue:183`, `DiffTab.vue`, `PreviewPanel.vue`, `GitBranchBar.vue`, `TerminalPanel.vue`, `MediaPanel.vue`, `AgentMessage.vue`, `KanbanToolbar.vue`, `FileExplorer.vue`, `PanelTab.vue` and `PanelActions.vue`.
- Compact chips and triggers (`KanbanCardView.vue`, `size-5` icon buttons) meet the **24×24 px** minimum hit area. Use padding or a pseudo-element hit area so the visuals don't change.

Touches many headers and toolbars. Check for file overlap with `A11Y-4`/`A11Y-5` before running in parallel. Skip Prose files (WS36).

## Done when
axe reports 0 `button-name` violations. Lint, typecheck and tests pass.
