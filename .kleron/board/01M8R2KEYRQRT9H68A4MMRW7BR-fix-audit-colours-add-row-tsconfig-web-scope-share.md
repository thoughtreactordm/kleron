---
taskId: 01M8R2KEYRQRT9H68A4MMRW7BR
title: >-
  Fix audit-colours #add-row, tsconfig.web scope, shared/chat.ts boundary & dead
  files
status: in-review
priority: high
labels:
  - hardening
  - guardrails
workstream: WS46
workstreamId: WS46-1
order: 1
created: '2026-12-01T05:52:51.159Z'
updated: '2026-12-01T14:34:09.737Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream A → A1 (placeholder `HYG-1`, D9).

**Why first:** `SettingsOllamaModels.vue:24` (`<template #add-row>`) makes `audit:colours` fail `npm run lint`. That blocks WS45, so this unblocks it.

## Scope
- **`scripts/audit-colours.mjs`**: ignore Vue slot shorthand (`#slot-name` inside `<template …>`, or followed by `-`). Extend the scan to `src/shared/`, excluding `theme/` and `ansiPalettes.ts`.
- **`tsconfig.web.json:8`**: drop the broad `src/**/*.ts|tsx|vue` globs that pull `src/main/` into `vue-tsc`. Include only `src/renderer/src/**/*`, `src/shared/**/*`, `src/preload/*.d.ts`, `auto-imports.d.ts` and `components.d.ts`.
- **Process boundary**: move `ChatMessagePart` and `ChatMessageRole` from `src/renderer/src/types/chat.ts` to `src/shared/chat.ts`. Update `src/main/services/ChatDatabase.ts:29` and `src/main/kleron-tools/hub.ts:31`. Fix `src/renderer/src/stores/__tests__/projectGit.test.ts:5`, which imports `src/main/store/schema`.
- **Dead code**: delete `src/main/spike/` (656 LOC), `src/renderer/src/composables/useFileSystem.ts` (0 importers), the `ipcMain.on('ping', …)` handler in `src/main/ipc/windowHandlers.ts:20` and unreferenced `scripts/spike-*` probes. Add the prefix to the bare `console.error` at `src/preload/index.ts:2113`.

## Done when
- `npm run lint`, `npm run typecheck` and `npm run test:run` pass on `ws46/integration`.
- No `src/main` file is in the `tsconfig.web` program, and there are 0 main ↔ renderer imports.
