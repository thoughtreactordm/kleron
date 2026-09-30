---
taskId: 01KV8HJC1PG9APMTNVYQSY5454
title: Preview webview off-screen on macOS (bug)
status: in-review
priority: low
labels:
  - renderer
  - preview
  - bug
  - macos
workstream: WS9
workstreamId: WS9-2
effort: medium
order: 3
created: '2026-06-16T15:42:29.430Z'
updated: '2026-09-27T06:04:02.264Z'
---
**Agent:** _tbd_ (effort: medium) · PreviewPanel webview (Electron BrowserView) renders off-screen on macOS.

**Goal:** Fix BrowserView positioning so preview content aligns with the panel's visual bounds on macOS. User has Mac access to verify.

### Scope
- `src/renderer/src/components/panels/PreviewPanel.vue:500-516` — `reportBounds()` calls `window.api.previewSetBounds()` with rect coords; verify correctness on macOS (devicePixelRatio handling ~:509).
- Main-process IPC handler for `previewSetBounds` (in `src/main/`): check BrowserView positioning for macOS-specific issues (NSWindow coordinate inversion, scale factor).
- Test on macOS: open PreviewPanel, start a session, check alignment + resize.

### Verify
- Webview renders in the correct region on macOS; no off-screen/clipping; repositions on resize.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
None. Push → in-review. Context: [[pre-1-0-backlog-triage]].
