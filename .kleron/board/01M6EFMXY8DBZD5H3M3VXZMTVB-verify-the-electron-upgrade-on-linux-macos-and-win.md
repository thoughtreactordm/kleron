---
taskId: 01M6EFMXY8DBZD5H3M3VXZMTVB
title: 'Verify the Electron upgrade on Linux, macOS and Windows'
status: backlog
priority: medium
labels:
  - electron
  - cross-platform
  - human-verify
workstream: WS33
workstreamId: WS33-3
workstreamDependsOn:
  - WS22
dependsOn:
  - 01M6EFMMZQEX2P2E8QVQGSCCRX
order: 175
created: '2026-11-02T15:57:02.788Z'
updated: '2026-11-02T15:57:02.788Z'
---
## Why

A new Electron major changes the Node ABI, Chromium and the per-OS packaging. Native modules (`better-sqlite3`, `node-pty`) and the platform layer (WS22) are where it breaks, and those only show up on the real OS.

## Checklist (per platform: Linux AppImage, macOS, Windows)

- [ ] Packaged build installs and launches
- [ ] Chat history loads (better-sqlite3)
- [ ] Terminal spawns a shell and resizes (node-pty: macOS spawn-helper, Windows ConPTY)
- [ ] Git panel status, diff and commit work
- [ ] Preview starts, and agent screenshot/console readback works
- [ ] Artifact HTML renders; popups from an artifact stay sandboxed
- [ ] Speech: Piper TTS and Whisper STT
- [ ] Tray, close-to-tray and login start (Familiar)
- [ ] macOS: signing/notarization still passes; check `app.asar` contents with `LC_ALL=C` grep (see Mac build gotchas memory note)

Log anything broken as a bug card in WS33.
