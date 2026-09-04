---
taskId: 01M1KWDQQBCME9D7V414365Z10
title: 'Local-install loader — fail-closed discover, reload, Settings errors'
status: in-progress
priority: high
labels:
  - widgets
  - api
workstream: WS3
workstreamId: WS3-6
dependsOn:
  - 01M1KWD177PXY08BSKDQQYWGE9
agent: claude-opus-4.8
effort: medium
order: 4
created: '2026-09-03T14:58:01.579Z'
updated: '2026-09-04T00:59:46.887Z'
---
**Agent:** _tbd_ (effort: medium) · [[panel-widgets-api-design]] Q7. Fail-closed filesystem install. No npm, zip, or marketplace.

**Goal:** `widgets:discover` validates a widget folder before the renderer ever sees it, surfaces failures in Settings, and can reload without restarting the app.

### Scope
- `src/main/ipc/widgetHandlers.ts:13-40` — return `{ ok, manifest, code, error }[]` (or a sibling `widgets:discover` result shape with errors, coordinated with preload). Per folder:
  1. Skip non-directories.
  2. Parse `manifest.json`; on failure include `{ folder, error }` (do not swallow).
  3. Reject unless `apiVersion === 1` (WS3-2 already skips in renderer — **move the check to main** so unsigned bytes never ship to the iframe).
  4. `id === folder name`, `id` matches `^[a-z][a-z0-9-]*$`, `author` is a non-empty string, `entry` (default `index.js`) exists **inside** the folder (no `..`).
  5. Unknown `permissions` keys → **fail closed**.
  6. Collision with a builtin id → skip external, report collision. Builtins win.
- Main must not `eval` widget code. Bytes only; protocol (WS3-3) serves them.
- New IPC `widgets:reload` — re-scan, renderer disposes removed externals (`unregister`) and registers new ones.
- `SettingsWidgets.vue` — “Reload widgets” button; list skipped folders with the reason; keep the `~/.kleron/widgets/` hint.
- Folder layout (document in Settings description, do not scaffold for the user):
  `~/.kleron/widgets/<id>/{manifest.json, index.html|index.js, assets/, data/}`.

### Out of scope
- `<project>/.kleron/widgets/` (registry is app-scoped, `stores/widgets.ts:65-70`).
- chokidar / auto-watch.
- npm, zip, marketplace.

### Verify
- Manifest missing `apiVersion`, mismatched id/folder, path-escaping `entry`, unknown permission → listed in Settings, not loaded.
- Builtin `todo` folder dropped into `~/.kleron/widgets/todo/` does not replace the Vue builtin.
- Reload picks up a newly dropped valid widget without app restart.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends WS3-3 (same `widgetHandlers.ts` + protocol jail). Parallel with WS3-4/5 after 3 lands — do not start in parallel with 3. Palette/Settings per M2.5. Push → in-review. Design: [[panel-widgets-api-design]] Q7.
