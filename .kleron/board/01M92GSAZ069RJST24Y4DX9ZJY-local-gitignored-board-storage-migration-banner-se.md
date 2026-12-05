---
taskId: 01M92GSAZ069RJST24Y4DX9ZJY
title: 'Local / gitignored board: storage, migration banner & settings'
status: in-review
priority: high
labels:
  - phase-1
  - local-board
workstream: WS50
workstreamId: WS50-2
dependsOn:
  - 01M92GRSMN6JS8MPS9GHSYZZK9
order: 1
created: '2026-12-05T07:13:08.061Z'
updated: '2026-12-05T07:56:23.488Z'
---
Spec: [[spec-kanban-v2]] §4.1 (V6, H) and §9 Experience Modes.

Make Kleron's Kanban board local (gitignored via `.git/info/exclude`) by default for new projects so day-job ICs never dirty company repos, and offer an opt-in migration banner for existing tracked boards.

## Scope

- **Git exclude & tracking helpers (main)**:
  - Reuse `excludeFromGit` in `src/main/util/workspaceFiles.ts` (avoid duplicating git exclude plumbing). Add companion helpers for:
    - appending entries idempotently to `.gitignore`
    - probing whether `.kleron/board.json`, `.kleron/board/`, or `.kleron/workstreams.json` are currently tracked (`git ls-files`) or excluded (`git check-ignore`)
    - running `git rm --cached` on tracked board paths (only on explicit user action) plus writing the chosen exclude target.
  - Default board-local entries: `.kleron/board.json`, `.kleron/board/`, `.kleron/workstreams.json`. Keep `.kleron/checks.json` and `.kleron/wiki/` independent by default, with an optional toggle to exclude `.kleron/` wholesale in `.git/info/exclude` for strict employer repos.
- **New project initialization**:
  - Update `KanbanService.init()` (`src/main/services/KanbanService.ts`) to accept an optional storage mode (`'exclude' | 'gitignore' | 'tracked'`, defaulting from setting `kanban.defaultBoardStorage`, default `'exclude'`) and apply the exclude rules on initial board creation inside a git repo. Outside a git repo, skip cleanly.
  - Ensure `kleron_create_project` (`src/main/kleron-tools/workspace.ts`) and `maybeAutoInitKanban` (`src/main/ipc/kanbanHandlers.ts`) honour the default.
- **IPC & preload**:
  - Add typed channels in `src/shared/ipc/contract.ts`, `src/main/ipc/kanbanHandlers.ts`, and `src/preload/domains/kanban.ts`:
    - `kanban:getStorageStatus` (returns `{ inGitRepo, trackedFiles, excludedBy, offerMigration }`)
    - `kanban:migrateToLocal` (`{ target: 'exclude' | 'gitignore', excludeAllKleron?: boolean }`)
    - `kanban:dismissLocalBoardBanner`
    - Extend `kanban:init` to accept optional `{ storage?: 'exclude' | 'gitignore' | 'tracked' }`.
- **Settings (all 3 schema files + UI)**:
  - Add `kanban.defaultBoardStorage: 'exclude' | 'gitignore' | 'tracked'` (default `'exclude'`, `tier: 'ungated'` — sub-setting of `kanban.enabled`, Lite+ per §9) and `kanban.localBoardBannerDismissed: string[]` (default `[]`, `tier: 'ungated'`) in `src/shared/settings/{types,defaults,metadata}.ts`.
  - Wire `kanban.defaultBoardStorage` into `src/renderer/src/components/settings/SettingsKanban.vue` via `settingModel(...)`.
- **Renderer UI & palette**:
  - Empty-board state in `src/renderer/src/components/panels/kanban/KanbanPanel.vue`: keep one-click "Initialize Board" defaulting to local (`.git/info/exclude`), with a compact option/dropdown for `.gitignore` (personal repo) or Tracked.
  - New `src/renderer/src/components/panels/kanban/KanbanLocalBoardBanner.vue` (modeled on `KanbanChecksBanner.vue`): shown when an existing repo tracks board files and hasn't been dismissed — "Keep this board local?" with preview modal listing files to untrack via `git rm --cached`, radio/select for `.git/info/exclude` (default) vs `.gitignore` + optional `.kleron/` wholesale toggle, and "Not now" dismiss. Never runs automatically. Use `notifyError` on failure.
  - Add palette command in `src/renderer/src/composables/commands/useKanbanCommands.ts` ("Kanban: Keep board local (git-exclude)").
- **Tests**:
  - Unit/integration tests against temp git repos covering: fresh init appends to `.git/info/exclude` with clean `git status`, `.gitignore` option, tracked-file detection, opt-in `git rm --cached` migration leaves files intact on disk while untracking them, and non-git folder no-op.
  - Verify `src/shared/settings/__tests__/modes.test.ts` passes.

## Done when

Initializing a board in a git repo leaves `git status` clean by default via `.git/info/exclude`; tracked repos offer the dismissible opt-in migration banner and untrack cleanly only on confirmation; settings and palette command work; `npm run lint && npm run typecheck && npm run test:run` pass.

**Sequencing:** After WS50-1. Parallel with WS50-3 and WS50-4 (coordinate minor addition in `useKanbanCommands.ts` with WS50-4). Branch: `ws50/local-gitignored-board` off `0-29-0/integration`.
