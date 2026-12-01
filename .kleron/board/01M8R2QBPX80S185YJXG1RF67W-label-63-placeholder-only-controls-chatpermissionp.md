---
taskId: 01M8R2QBPX80S185YJXG1RF67W
title: >-
  Label ~63 placeholder-only controls, ChatPermissionPrompt aria-pressed, raise
  --ui-text-dimmed ≥ 4.5:1 + token contrast check
status: backlog
priority: high
labels:
  - hardening
  - a11y
workstream: WS49
workstreamId: WS49-3
workstreamDependsOn:
  - WS45
order: 82
created: '2026-12-01T05:54:58.907Z'
updated: '2026-12-01T05:54:58.907Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream D → D2, bullets 2–3 (placeholder `A11Y-3`, D8). Folds in [[accessibility-audit-2026-11]] #4 and #5.

## Scope
- Label the **~63 placeholder-only form controls**: `FileExplorer`, `FindInFilesPane`, `KanbanToolbar`, `EditorFindWidget`, `EditorGotoLineWidget`, `GitCommitBox`, `KanbanCardView`, inline rename inputs, and the unlabelled settings switches *(#4)*. Use `UFormField` labels, or `aria-label` where there is no visible label.
- Add `aria-pressed` or radio-group semantics to `ChatPermissionPrompt.vue:80-99`.
- Raise `--ui-text-dimmed` in `src/shared/theme/` to **≥ 4.5:1** against `bg-default` and `bg-elevated` in the dark, light and Noctalia palettes *(#5)*.
- Add automated token-contrast checks, plus checks on `text-*/NN` opacity, to `scripts/audit-colours.mjs` so `npm run lint` fails on a regression.

**Settings switch labels are gated on WS45.** It is merged into `0-28-3/integration`; confirm its cards are done before editing WS45-owned tabs.

## Done when
axe reports 0 `label` and `color-contrast` violations, and the contrast audit runs in lint. Lint, typecheck and tests pass.
