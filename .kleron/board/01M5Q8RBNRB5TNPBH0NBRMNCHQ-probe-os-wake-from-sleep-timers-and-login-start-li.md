---
taskId: 01M5Q8RBNRB5TNPBH0NBRMNCHQ
title: 'Probe: OS wake-from-sleep timers and login start (Linux, macOS, Windows)'
status: in-review
priority: medium
labels:
  - familiar
  - probe
  - platform
workstream: WS31
workstreamId: WS31-3
workstreamDependsOn:
  - WS22
effort: medium
order: 1
created: '2026-10-24T15:34:03.190Z'
updated: '2026-10-25T04:42:17.429Z'
---
**Goal:** Find out, per OS, whether Kleron can wake the machine shortly before a scheduled Familiar run and start itself hidden at login, and what one-time setup each needs. Spec: [[spec-familiar]] D10, §5.9.

### Scope
- **Linux** (test on the user's CachyOS machine):
  - A systemd user timer with `WakeSystem=true`: does it work without privileges?
  - `rtcwake` (root).
  - logind inhibitors.
  - An XDG autostart `.desktop` file for login start.
- **macOS:**
  - `pmset schedule wake` (sudo?), and whether a one-time privileged setup step is acceptable.
  - `app.setLoginItemSettings({ openAtLogin, openAsHidden })`.
- **Windows:**
  - A per-user Task Scheduler task with "Wake the computer to run this task", created without admin rights.
  - `app.setLoginItemSettings`.
- **Electron:**
  - `powerMonitor` `suspend` / `resume` / `unlock-screen` events.
  - What `powerSaveBlocker.start('prevent-app-suspension')` actually holds.
  - How far JS timers drift across sleep.
- Record behavior with the lid closed and on battery.

### Output
- Add a "Probe findings: uptime" section to [[spec-familiar]] with a table per OS: mechanism, privileges needed, exact one-time setup command, reliability, and fallback (catch-up on wake).
- Note where each piece belongs in the WS22 platform layer (`src/shared/platform.ts`, `src/main/platform/`).

### Verify
- Findings are written into the spec and the user has reviewed them.

### Lifecycle / sign-off
Push → in-review.
