---
taskId: 01M6EFMXY8DBZD5H3M3VXZMTVB
title: 'Verify the Electron upgrade on Linux, macOS and Windows'
status: in-progress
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
  - 01M6ENPGYCJYP776QVX4Q8QZHC
order: 0
created: '2026-11-02T15:57:02.788Z'
updated: '2026-11-02T18:35:39.189Z'
---
## Why

A new Electron major changes the Node ABI, Chromium and the per-OS packaging. Native modules (`better-sqlite3`, `node-pty`) and the platform layer (WS22) are where it breaks, and those only show up on the real OS. Target and risk list: `spec-electron-upgrade`.

## Checklist (per platform: Linux AppImage/deb, macOS, Windows)

- [ ] Packaged build installs and launches (macOS: 13 Ventura or newer is now required)
- [ ] Chat history loads (better-sqlite3 13 / N-API). **Linux:** confirm the bundled prebuild's glibc floor runs on our oldest supported distro baseline
- [ ] Terminal spawns a shell and resizes (node-pty: macOS spawn-helper, Windows ConPTY)
- [ ] Git panel status, diff and commit work
- [ ] Preview starts, and agent screenshot/console/network readback and click/type work
- [ ] Preview security (WS33-8): `window.open` from a previewed page opens the system browser, not an Electron window; `getUserMedia` from a previewed page is denied; Kleron's own mic and copy still work in the main window and a popout
- [ ] Artifact HTML renders; popups from an artifact stay denied
- [ ] Copy and paste through the clipboard IPC (async clipboard, A1)
- [ ] Open Folder / Open Workspace dialogs start in a sensible folder, not Downloads (A4)
- [ ] Speech: Piper TTS and Whisper STT
- [ ] Tray, close-to-tray and login start (Familiar)
- [ ] **macOS:** Familiar notifications. Unsigned builds should hit the `failed` fallback (A5), not vanish
- [ ] **macOS:** check `app.asar` contents with `LC_ALL=C` grep (see Mac build gotchas memory note)
- [ ] **Linux:** title-bar controls with left-hand buttons (GNOME `button-layout` set to `close,minimize,maximize:`) and on KDE: header content is not covered (A2); rounded corners look right (A3)

Log anything broken as a bug card in WS33.
