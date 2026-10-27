---
taskId: 01M5X22H7TNDZVNCMRVX6A1HJ7
title: >-
  Uptime: single instance, close-to-tray, hidden login start, macOS menu bar
  tray and quit prompt
status: in-review
priority: high
labels:
  - familiar
  - platform
workstream: WS31
workstreamId: WS31-17
workstreamDependsOn:
  - WS22
dependsOn:
  - 01M5X225KP30M1JD4H6FBZGBVN
effort: high
order: 33
created: '2026-10-26T21:32:43.128Z'
updated: '2026-10-26T23:46:35.327Z'
---
**Goal:** Keep Familiar running when you close the window, start it hidden at login, and never run it twice. Spec: [[spec-familiar]] D10, D21, §5.9, §8 (close and quit), §13 Q4, Krew D21–D22.

### Scope
- **Single instance:** call `app.requestSingleInstanceLock()` at startup in `src/main/index.ts`. A second launch exits, and the `second-instance` handler shows and focuses the existing window (or opens one if none is left). A second launch with `--hidden` changes nothing. Dev and packaged builds have different userData, so they still run side by side; the §14.4 claim check covers that case.
- **Close to tray:** while `familiar.enabled` and `familiar.closeToTray` are both on, closing the last window hides it instead of tearing it down, and `window-all-closed` (`index.ts` ~404) doesn't quit. With Familiar off, behavior is exactly as today.
- **Start hidden:** if argv has `--hidden` (Linux, Windows) or `startedAtLogin()` is true (macOS), boot without showing a window. The host and tray start as usual. `familiar.startAtLogin` drives `setStartAtLogin` from WS31-16. Turning Familiar off also removes the login item.
- **Tray** (`WindowManager.createTray`, ~293):
  - Add a macOS path: a menu bar item with a template icon. The Dock icon stays (Q4).
  - While Familiar is on, the menu has: Open inbox (with the badge count), Pause Familiar / Resume (the existing `pauseMandates` / `resumeMandates`), Show Kleron and Quit. Reuse `setTrayBadge`. WS31-18 adds a "Next run" line.
- **Quit prompt** (§5.9, Krew D21–D22): quitting while runs are active opens a native dialog from main, so it works while the window is hidden. The options are:
  - **Stay.**
  - **Pause and quit:** park running runs with a recovery record, the same way Disable does.
  - **Finish current runs, then quit:** stop admitting new runs, and quit when the last one ends.
- **Settings:**
  - New keys: `familiar.closeToTray` (default `true`) and `familiar.startAtLogin` (default `false`; the enable flow offers it). Add them to `schema.ts`, and to `metadata.ts` as `tier: 'ungated' // sub-setting of familiar.enabled`.
  - Wire both into `SettingsFamiliar.vue`, plus the Linux compositor hint from `loginItem`.
  - Record both rows in the tier table of [[spec-experience-modes]].

### Verify
- Linux (here): close goes to the tray; a second launch focuses the window; a login start comes up hidden; with Familiar off, close quits as before.
- The quit prompt's three options each behave as described, with a run active.
- macOS and Windows: add the tray and login checks to [[ws31-uptime-probe-runbook]] and run them when a machine is at hand.
- `npm run lint && npm run typecheck`. GUI check in your dev instance ([[runs-app-from-main-checkout]]).

### Lifecycle / sign-off
PR into the P2 release's integration branch. Push, then In Review.
