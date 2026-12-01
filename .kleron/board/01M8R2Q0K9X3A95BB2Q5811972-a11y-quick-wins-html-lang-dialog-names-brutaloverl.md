---
taskId: 01M8R2Q0K9X3A95BB2Q5811972
title: >-
  A11y quick wins: html lang, dialog names, BrutalOverlay modal/trap, Triage
  button, iframe titles, label-content-name fixes
status: backlog
priority: high
labels:
  - hardening
  - a11y
workstream: WS49
workstreamId: WS49-1
order: 80
created: '2026-12-01T05:54:47.527Z'
updated: '2026-12-01T05:54:47.527Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream D → D1 (placeholder `A11Y-1`, decision D8). Folds in [[accessibility-audit-2026-11]] #3, #6, #7, #8, #14.

## Scope
- `<html lang="en">` in `src/renderer/index.html:2` and in the popout and widget HTML shells *(#6)*.
- Accessible dialog names (`title` / `aria-label`) on `CommandPalette.vue:2`, `SubagentModal.vue:4` and the palette listbox *(#7)*.
- Hidden widget iframes (`stores/widgets.ts:321`) get a `title`, or `aria-hidden="true" tabindex="-1"` *(#14)*.
- `KanbanTriageSection.vue:8` gets a real `<button type="button">` trigger *(#3)*.
- Fix the 5 `label-content-name-mismatch` triggers (workspace-mode toggle, project picker, 3 status-bar usage meters) so each `aria-label` starts with the visible text *(#8)*.
- `BrutalOverlay.vue:11-39` becomes `<UModal :dismissible="false">` (or `role="alertdialog" aria-modal="true"`), with a focus trap, focus restoration and `motion-reduce:`.

## Done when
axe shows 0 violations for these rules on Hub, Space, the palette and the overlay. Lint, typecheck and tests pass.
