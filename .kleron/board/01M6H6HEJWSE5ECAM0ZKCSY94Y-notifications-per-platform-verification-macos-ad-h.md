---
taskId: 01M6H6HEJWSE5ECAM0ZKCSY94Y
title: 'Notifications: per-platform verification + macOS ad-hoc signing probe'
status: todo
priority: medium
labels:
  - 0.27.1
  - cross-platform
  - notifications
  - human-verify
workstream: WS34
workstreamId: WS34-6
dependsOn:
  - 01M6H6GKC1XGBRQGKAE0CEXDE9
  - 01M6H6GZDB7TQB319833J9SXFS
  - 01M6H6H6RXP2AYGN004594E6DA
order: 54
created: '2026-11-03T17:15:34.872Z'
updated: '2026-11-03T17:15:34.872Z'
---
Spec: [[spec-notifications]] §3.4, §6.

**Goal:** prove the layer on each platform before 0.27.1 ships.

### macOS probe
- Build with `mac.identity: '-'` (ad-hoc signing) in `electron-builder.yml` and check whether `Notification` shows or still emits `failed`.
- If it shows, keep ad-hoc signing and drop the "unsigned" note in the Settings tab.
- If it doesn't, keep the toast fallback and record that a Developer ID plus notarization is required (hand off to WS16 release CI).

### Linux
- Check on a daemon-backed desktop (Hyprland + noctalia, plus one of KDE or GNOME), and with **no** daemon running.
- With no daemon: does `failed` fire? If not, the toast fallback never triggers. Add a Settings hint ("No notification daemon answered"), e.g. a D-Bus `NameHasOwner` check for `org.freedesktop.Notifications`.
- Check AppImage and deb attribution and icon.

### Windows
- Test an **installed NSIS build**; the dev AUMID is `process.execPath`. Check that toasts show and clicks focus the app and open the conversation. Note that Focus Assist suppresses toasts.

### Matrix (each with Kleron unfocused)
- Turn finished, permission prompt, `ask_user`, agent error, wellbeing alert, Familiar approval (with tray badge), and the ntfy test push.
- With a Preview open, toasts move away from it or freeze only the view they overlap.

Record results in [[spec-notifications]] §3.4.
