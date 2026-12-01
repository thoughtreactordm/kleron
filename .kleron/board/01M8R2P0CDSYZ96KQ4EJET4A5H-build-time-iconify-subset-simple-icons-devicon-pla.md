---
taskId: 01M8R2P0CDSYZ96KQ4EJET4A5H
title: >-
  Build-time Iconify subset (simple-icons + devicon-plain), PanelHost/modal
  defineAsyncComponent & lazy Shiki
status: in-review
priority: high
labels:
  - hardening
  - perf
  - boot
workstream: WS48
workstreamId: WS48-1
dependsOn:
  - 01M8R2NMTSYVB3KQPYYHB7RQSN
order: 3
created: '2026-12-01T05:54:14.539Z'
updated: '2026-12-01T20:45:17.305Z'
---

Spec: [[spec-codebase-hardening]] §4 Stream C → C1, bullets 1–3 (placeholder `PRF-1`, decisions D5, D6). Paired with **WS25-22**: use its `perfSpan` boot trace to measure the gains.

## Scope

- **Iconify (D5)**: at build time, subset `simple-icons` (4.6 MB) and `devicon-plain` (2.8 MB) using the static scanner from `bundledIcons.test.ts` plus an explicit `EXTRA_BUNDLED_ICONS` allowlist. **Keep the full `lucide` set** (674 KB) so dynamic template-literal and widget icons never go blank. Remember that simple-icons draws with the colon form (`simple-icons:x`).
- **Async panels (D6)**: Chat and Explorer stay eager in `PanelHost.vue`. Wrap the other 16 panels and the `App.vue:245-268` shell modals in `defineAsyncComponent`, keeping `@xterm/*`, `@codemirror/*` and `katex` out of the initial Hub chunk.
- **Shiki**: in `src/renderer/src/utils/shiki.ts:8-42,113-121`, replace the 33 eager grammars with cached on-demand `highlighter.loadLanguage(lang)`.

Runs after WS47's renderer DRY card (`MOD-8`), which edits `PanelHost.vue`.

## Done when

- Initial icon payload drops by ≥7 MB.
- The Hub initial chunk excludes `@xterm/*`, `@codemirror/*` and `katex` (bundle analysis attached).
- No blank icons across Hub, Settings, Agents, Explorer.
- Lint, typecheck and tests pass.
