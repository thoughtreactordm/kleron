---
taskId: 01M8R2R185BMWMZA66GR8GPFTN
title: >-
  eslint-plugin-vuejs-accessibility, scripts/audit-a11y.mjs (npm run audit:a11y)
  & @vue/test-utils + happy-dom suite
status: backlog
priority: medium
labels:
  - hardening
  - a11y
  - tests
workstream: WS49
workstreamId: WS49-6
dependsOn:
  - 01M8R2Q0K9X3A95BB2Q5811972
  - 01M8R2Q60QQFBZCKBT1X4EZBY8
  - 01M8R2QBPX80S185YJXG1RF67W
  - 01M8R2QJ82CGDGV49RNQHBBKNQ
  - 01M8R2QTDAHD1TNDQ2B55TPMEB
order: 85
created: '2026-12-01T05:55:20.963Z'
updated: '2026-12-01T05:55:20.963Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream D → D4 (placeholder `A11Y-6`, decisions D8, D10). Final card in the stream.

## Scope
- Install `eslint-plugin-vuejs-accessibility` in `eslint.config.mjs`:
  - Rules that already pass go in as `error`.
  - The rest start as `warn` and flip to `error` once `A11Y-1..5` land.
  - Add a lint/audit check that rejects icon-only `UButton`s without an accessible name (steer to `IconButton`).
- Promote the Playwright `_electron` + axe-core runner from `/tmp/a11y-audit/` (see [[accessibility-audit-2026-11]]) to `scripts/audit-a11y.mjs`, run as `npm run audit:a11y` with WCAG 2.2 AA tags. It should cover Hub, Space, Explorer, Chat, Kanban, Wiki, the Command Palette and Settings.
- Add `@vue/test-utils` and `happy-dom` to Vitest. Write mounted smoke and keyboard/a11y interaction tests for `Chat.vue`, `CommandPalette.vue`, `KanbanBoard.vue` and `BrutalOverlay.vue`.

## Done when
- `npm run audit:a11y` reports **0 critical/serious** violations across all of those surfaces.
- `eslint-plugin-vuejs-accessibility` passes with 0 errors and its rules are at `error`.
- The mounted tests pass in `npm run test:run`.
