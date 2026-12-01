---
taskId: 01M8R2MX4FK70EQ59KYP27G6DH
title: >-
  Decompose PreviewSessionManager, LanguageServerService, fat
  gitHandlers/projectHandlers & Kanban checkout release
status: in-review
priority: medium
labels:
  - hardening
  - modularity
workstream: WS47
workstreamId: WS47-4
dependsOn:
  - 01M8R2MGB10YS3ASVQ2GPKXERB
order: 8
created: '2026-12-01T05:53:38.445Z'
updated: '2026-12-01T18:11:33.266Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream B → B4, bullets 1–3 (placeholder `MOD-4`).

## Scope
- **`PreviewSessionManager.ts` (2,058 LOC)**: split into `PreviewServerLifecycle.ts` and `PreviewViewHost.ts` (breaking up the 255-LOC `wireSessionView`), plus CDP/screenshot retention.
- **`LanguageServerService.ts` (1,680 LOC)**: split into `LanguageServerSession.ts`, `LanguageServerManager.ts` and `lspNormalizers.ts`.
- **Fat IPC handlers**: move git business logic from `src/main/ipc/gitHandlers.ts` (the 385-LOC `registerGitHandlers`) into `src/main/git/gitService.ts`, and workspace-restoration logic from `src/main/ipc/projectHandlers.ts` into a dedicated service.
- Move the Kanban `in-review` checkout release into `KanbanService`. It is duplicated in `kleron-tools/kanban.ts:105-109` and `ipc/kanbanHandlers.ts:13-19`. ⚠ `KanbanService` overlaps WS43: rebase on `ws43/integration` or wait for WS43 v1.

(Kiro shims and cloud executors moved to `MOD-3`, which owns the adapters.)

## Done when
Preview, LSP (open/close space, 2-min grace), git panel actions and space restore behave the same. No file in scope is over 1,500 LOC. Lint, typecheck and tests pass.
