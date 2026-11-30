---
taskId: 01M35K3V79P760Z01E5C3V4N0B
title: 'platform: cross-platform pty helper & spawn lifecycle (ptyHelper.ts)'
status: in-review
priority: low
labels:
  - platform
  - terminal
workstream: WS22
workstreamId: WS22-4
effort: low
order: 3
created: '2026-09-22T22:17:21.889Z'
updated: '2026-11-29T19:44:56.051Z'
---
Extract node-pty spawn helpers (macOS `spawn-helper` permission verification / chmod 0755, Windows ConPTY options, Linux fallback) from `src/main/terminal/TerminalManager.ts` into `src/main/platform/ptyHelper.ts`.
