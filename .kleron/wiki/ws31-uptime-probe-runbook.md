---
title: 'WS31-3 uptime probe: macOS and Windows runbook'
created: '2026-10-24T18:00:00.000Z'
updated: '2026-10-26T23:50:00.000Z'
---
# WS31-3 uptime probe: macOS and Windows runbook

> **2026-10-25:** keep-awake replaced wake timers (spec-familiar D10), so the `wake` runs below are no longer needed. `report` is still useful on new machines.

Commands for running the WS31-3 uptime probe on a Mac and a Windows machine. Linux is done. The results fill the macOS and Windows tables in [[spec-familiar]] §14.3. The probe script is `scripts/spike-uptime-probe.mjs` on branch `ws31/familiar-gate-probe`.

## Setup

```
git fetch && git checkout ws31/familiar-gate-probe && npm install
```

Run every command below from the repo root. The script path is relative, so running from anywhere else fails with `Unable to find Electron app at …\scripts\spike-uptime-probe.mjs`. An elevated Windows prompt opens in `C:\Windows\System32`, so `cd` into the repo there too.

## 1. Report

Dumps power state, what each `powerSaveBlocker` type holds at the OS level, and a login-item round trip (set, read, revert).

```
npx electron scripts/spike-uptime-probe.mjs report
```

- **macOS:** no special setup.
- **Windows:** run it from a normal prompt first. A failed `powercfg /requests` there is expected and is itself a result. Then run it again from an elevated prompt to see what the keep-awake request actually holds.

## 2. Wake

Arms an OS wake timer 120 s from now and logs sleep events and timer drift.

```
npx electron scripts/spike-uptime-probe.mjs wake 120
```

- **Put the machine to sleep as soon as it prints `PUT THE MACHINE TO SLEEP NOW`**, then don't touch it until about 2 minutes after the scheduled wake. The run ends by itself and prints a summary.
- **macOS:** it tries `pmset` without sudo first, which is expected to fail. Then it asks for your sudo password in the terminal.
- **Windows:** it creates a per-user scheduled task `KleronWakeProbe` without admin rights, and deletes it at the end.

Run the wake test three times:

1. Plugged in, lid open.
2. Lid closed.
3. On battery.

## 3. Tray, login start and quit (WS31-17)

These run in a **packaged** build: dev builds don't register a login item. Turn Familiar on in Settings first.

**Tray:**
- **macOS:** a menu bar item appears while Familiar is on, as a monochrome silhouette that follows a light or dark menu bar. The Dock icon stays. Turning Familiar off removes the item.
- **Windows:** the tray icon is there with Familiar on or off.
- The menu has Open inbox, Pause (or Resume) followed by your Familiar's name, Show Kleron and Quit. A hidden window's waiting count shows on the badge: as menu bar text on macOS, in the tooltip on Windows.
- Close the window. It hides, and the app keeps running. Show Kleron and a second launch both bring it back.

**Login start:**
- Turn on **Start at Login**, log out and log back in. Kleron starts with no window, and the tray item is there.
  - **macOS:** this is the first real check that `getLoginItemSettings().wasOpenedAtLogin` reads `true` (spec-familiar §14.3).
  - **Windows:** run `reg query HKCU\Software\Microsoft\Windows\CurrentVersion\Run`. If the Kleron entry has no `--hidden`, check for a `Kleron (login)` task in Task Scheduler.
- Turn Familiar off. The login item goes: System Settings → General → Login Items on macOS, or the Run key or task on Windows.

**Quit prompt:** with a run active, Quit from the tray opens a native dialog with three answers:
- **Stay:** nothing changes.
- **Pause and quit:** Kleron quits, and the run is parked in the inbox at the next start.
- **Finish current runs, then quit:** the tray shows "Quitting after …", and Kleron quits once the run ends.

## Logs

Each run writes `ws31-uptime-<mode>.log` in the OS temp directory and prints the full path at the end:

- macOS: `$TMPDIR/ws31-uptime-<mode>.log`
- Windows: `%TEMP%\ws31-uptime-<mode>.log`

Each `wake` run overwrites the previous log, so copy it out between runs. Paste the logs back into a chat so they can be folded into [[spec-familiar]] §14.3.
