---
taskId: 01M8R2MGB10YS3ASVQ2GPKXERB
title: Break the 36-file main-process runtime circular SCC + CI cycle guard
status: in-review
priority: high
labels:
  - hardening
  - modularity
workstream: WS47
workstreamId: WS47-2
order: 2
created: '2026-12-01T05:53:25.343Z'
updated: '2026-12-01T17:23:38.418Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream B → B2 (placeholder `MOD-2`).

## Scope
- **`windowBroadcast.ts`**: replace the direct `WindowManager` / `PopoutWindowManager` imports with `registerBroadcastTarget(fn)`, wired in `src/main/index.ts`.
- **Preview's inverted dependency**: move `revokeAgentPreviewControl` and the grant state out of `src/main/kleron-tools/preview.ts:86-97` into `src/main/preview/`.
- **`AgentSessionService` ↔ `delegate/index.ts`**: inject the session lookup/cancel callback into `DelegateJobService` at wiring time.
- Add a lightweight cycle guard (a Vitest test or a script in `npm run lint`) over `src/main/` and `src/renderer/src/stores/`, so new **value** cycles fail CI. Type-only imports are allowed. The store side starts with an allowlist of the 13 known store cycles, which WS47's chat-store card (`MOD-6`) empties.

## Done when
0 value cycles in `src/main/`, the guard runs in CI, and lint, typecheck and tests pass.

Runs before the main-process decomposition card (`MOD-4`), which builds on the preview grant move.
