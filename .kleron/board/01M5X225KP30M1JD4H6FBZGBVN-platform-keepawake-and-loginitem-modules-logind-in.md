---
taskId: 01M5X225KP30M1JD4H6FBZGBVN
title: >-
  Platform: keepAwake and loginItem modules (logind inhibitor, XDG autostart,
  login items)
status: in-review
priority: high
labels:
  - familiar
  - platform
workstream: WS31
workstreamId: WS31-16
workstreamDependsOn:
  - WS22
effort: medium
order: 31
created: '2026-10-26T21:32:31.220Z'
updated: '2026-10-26T23:01:32.747Z'
---
**Goal:** Put the two OS primitives D10 needs into WS22's platform layer, so the scheduler and the app lifecycle stay OS-agnostic. P2's first card. Spec: [[spec-familiar]] D10, §5.9, §14.3 ("Where it goes in the platform layer").

### Scope
- **`src/main/platform/keepAwake.ts`:** `holdAwake(reason)` returns a release function. Export it from the `index.ts` barrel.
  - macOS and Windows: `powerSaveBlocker.start('prevent-app-suspension')`.
  - Linux: a logind `sleep:idle` block inhibitor, either a held `systemd-inhibit --what=sleep:idle --mode=block` child or `org.freedesktop.login1.Manager.Inhibit` over D-Bus with the fd kept open. Electron's blocker does nothing on Linux (§14.3). Never take `handle-lid-switch`.
  - Holds are ref-counted, so overlapping reasons share one OS hold, and release is idempotent. With no logind, log once to diagnostics and return a no-op release.
- **`src/main/platform/loginItem.ts`:** `setStartAtLogin(on)`, `getStartAtLogin()` and `startedAtLogin()`.
  - Linux: write or remove `~/.config/autostart/kleron.desktop` with `Exec=<launcher> --hidden`. For an AppImage the launcher is `$APPIMAGE`, never `process.execPath`. Return the `exec-once = <launcher> --hidden` hint for the settings UI, for compositors that ignore XDG autostart.
  - macOS: `setLoginItemSettings({ openAtLogin })`. `startedAtLogin()` reads `wasOpenedAtLogin`, because `openAsHidden` is gone.
  - Windows: `setLoginItemSettings({ openAtLogin, args: ['--hidden'] })`. The probe saw `launchItems` report `args: []`, so check that the Run key really holds `--hidden`. If it doesn't, fall back to a Task Scheduler logon trigger (§14.3).
- Inject the spawn and fs seams, so both modules unit-test without Electron ([[vitest-no-electron-stub]]).
- No settings and no callers yet. WS31-17 and WS31-18 wire them.

### Verify
- Unit tests for each OS branch: spawn args, `.desktop` content, the AppImage launcher, ref-counting.
- Linux: `systemd-inhibit --list` shows Kleron's inhibitor while it's held, and not after release.
- Close what you can reach from §14.3 "Still to verify": the hold stopping a real idle suspend (set a 1–2 minute idle timeout), and `--hidden` landing in the Windows Run key. Record the results in §14.3.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the P2 release's integration branch. Push, then In Review.
