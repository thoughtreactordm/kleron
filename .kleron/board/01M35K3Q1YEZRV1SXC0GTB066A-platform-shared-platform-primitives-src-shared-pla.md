---
taskId: 01M35K3Q1YEZRV1SXC0GTB066A
title: 'platform: shared platform primitives (src/shared/platform.ts)'
status: backlog
priority: medium
labels:
  - platform
  - cross-platform
  - shared
workstream: WS22
workstreamId: WS22-1
effort: medium
order: 85
created: '2026-09-22T22:17:17.621Z'
updated: '2026-09-23T15:10:18.414Z'
---
Create `src/shared/platform.ts` defining `isWindows`, `isMac`, `isLinux`, platform key modifier helpers (`isPrimaryModifier(e)` -> `meta` on macOS, `ctrl` on Windows/Linux), and path normalization utilities. Clean up ad-hoc `process.platform === 'darwin'` in `WindowManager.ts`, `PopoutWindowManager.ts`, `PreviewSessionManager.ts`, and renderer components.
