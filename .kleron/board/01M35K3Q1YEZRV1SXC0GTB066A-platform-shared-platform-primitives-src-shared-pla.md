---
taskId: 01M35K3Q1YEZRV1SXC0GTB066A
title: 'platform: shared platform primitives (src/shared/platform.ts)'
status: in-review
priority: medium
labels:
  - platform
  - cross-platform
  - shared
workstream: WS22
workstreamId: WS22-1
effort: medium
order: 1
created: '2026-09-22T22:17:17.621Z'
updated: '2026-11-29T19:35:49.228Z'
---
## Status (2026-11-29 re-scope)

Not started. `src/shared/platform.ts` does not exist yet.

Since this card was cut, `src/main/platform/` has appeared (`environment.ts`, `executable.ts`, `keepAwake.ts`, `loginItem.ts`, barrel `index.ts`). Main-only helpers belong there. `src/shared/platform.ts` should hold only what both processes can use: platform predicates and the primary-modifier helper.

## Scope

Create `src/shared/platform.ts` with:
- `isWindows`, `isMac`, `isLinux`
- `isPrimaryModifier(e)`: `meta` on macOS, `ctrl` on Windows/Linux
- path normalisation utilities

Then replace the ad-hoc `process.platform === 'darwin'` checks in:

**Main**
- `src/main/window/WindowManager.ts`
- `src/main/window/windowTheme.ts`
- `src/main/preview/PreviewSessionManager.ts`
- `src/main/ipc/windowHandlers.ts`
- `src/main/services/FileWatcherService.ts`
- `src/main/services/shells.ts`
- `src/main/services/speech/piperPaths.ts`
- `src/main/familiar/squad/squadGate.ts`
- `src/main/platform/environment.ts`, `keepAwake.ts`, `loginItem.ts`

**Renderer**
- `src/renderer/src/components/TopMenu.vue`
- `src/renderer/src/components/settings/SettingsNotifications.vue`
- `src/renderer/src/composables/useAgentConfig.ts`
- `src/renderer/src/stores/terminal.ts`
- `src/renderer/src/codemirror/commandRegistry.ts`

`PopoutWindowManager.ts` (named in the original card) no longer has a darwin check. Re-grep before starting, since this list drifts.
