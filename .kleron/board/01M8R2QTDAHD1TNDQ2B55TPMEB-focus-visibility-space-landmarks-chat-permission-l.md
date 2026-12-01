---
taskId: 01M8R2QTDAHD1TNDQ2B55TPMEB
title: >-
  Focus visibility, Space landmarks, chat/permission live regions,
  reduced-motion + forced-colors, status-dot labels
status: backlog
priority: medium
labels:
  - hardening
  - a11y
workstream: WS49
workstreamId: WS49-5
order: 84
created: '2026-12-01T05:55:13.960Z'
updated: '2026-12-01T05:55:13.960Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream D → D3, bullets 3–5 (placeholder `A11Y-5`, D8). Folds in [[accessibility-audit-2026-11]] #10, #11, #13, #15.

## Scope
- **Focus visibility** *(#10)*:
  - Remove `tabindex="-1"` from `.code-copy-btn` (`utils/markdown.ts:80`).
  - Add `focus-within:opacity-100 focus-within:pointer-events-auto` to `AgentMessage.vue:83` and the ~12 hover-only reveal sites (`HubSpacesColumn.vue:172`, `insights/*`).
  - Add a `.panel-host [role=treeitem]:focus-visible` ring.
  - Replace the 6 bare `outline-none` sites with `focus-visible:` rings: `KanbanBoard.vue:5`, `ArtifactSvgView.vue:23`, `ChatPermissionPrompt.vue:112`, `TerminalPanel.vue:42`, `ChatSidebar.vue:98`, `ContextCardChip.vue:74`.
- **Landmarks and headings** *(#13)*:
  - `<main>` plus an active-space `<h1>` inside a Space (`App.vue`).
  - `<footer>`/`role="contentinfo"` on `BottomBar.vue`.
  - A named `role="region"` for each dock group.
  - Fix the heading jumps in `WellbeingPanel` and `AgentsPanel`.
- **Live regions** *(#11)*:
  - A polite turn-boundary live region in `Chat.vue`.
  - `role="alert"` on errors in `ChatPermissionPrompt.vue` and `VersionControlView.vue`.
  - A single `.sr-only` live text in `GeneratingIndicator.vue`.
  - `.sr-only`/`aria-label` on the colour-only status dots (`WidgetSlot`, `SpaceTile`, `FamiliarTile`).
- **Motion and forced colours** *(#15)*:
  - Global `@media (prefers-reduced-motion: reduce)` and `@media (forced-colors: active)` blocks in `src/renderer/src/assets/main.css`.
  - Guard the remaining `animate-ping`/`animate-pulse`/`animate-spin` uses and the `chat-markdown.css` keyframes.

Touches `App.vue`, `main.css` and `Chat.vue`. Coordinate with WS47's `MOD-7` (Chat.vue/App.vue split).

## Done when
axe reports 0 landmark, region and heading violations on Hub and Space. Every interactive element shows a visible focus ring. Reduced-motion stops the non-essential animation. Lint, typecheck and tests pass.
