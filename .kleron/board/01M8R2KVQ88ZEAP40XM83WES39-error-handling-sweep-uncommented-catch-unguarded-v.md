---
taskId: 01M8R2KVQ88ZEAP40XM83WES39
title: >-
  Error-handling sweep: uncommented .catch(), unguarded void window.api.*, bare
  console.*
status: in-review
priority: medium
labels:
  - hardening
  - error-handling
workstream: WS46
workstreamId: WS46-3
order: 5
created: '2026-12-01T05:53:04.229Z'
updated: '2026-12-01T15:08:05.857Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream A → A3, first bullet (placeholder `HYG-3`).

Concrete rule violations against AGENTS.md § Error Handling / § Diagnostics. The broader log-coverage audit stays in **WS26-9**, which is separate.

## Scope
- Resolve all **18 uncommented `.catch(() => {})`** calls across 12 files: add a comment saying why the failure is expected, or log/report it.
- Guard all **8 unguarded `void window.api.*`** calls: `stores/chat.ts:1473,2969,3612`, `useProseAi.ts:202`, `useThemeSync.ts:280`, `useArtifactView.ts:128,188`, `codemirror/lsp/bridge.ts:288,294`. Use `notifyError` for user actions and `swallowTransient` per `errorStrategy.ts` for polls.
- Prefix the 2 bare `console.*` calls.
- Empty-state loaders log their failures instead of silently clearing to `[]`.

## Done when
0 uncommented `.catch(() => {})`, 0 unguarded `void window.api.*`, 0 bare `console.*`. Lint, typecheck and tests pass.

Note: `stores/chat.ts` lines overlap WS47's chat-store decomposition (`MOD-6`). Land this first.
