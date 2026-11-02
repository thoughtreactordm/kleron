---
taskId: 01M6EFMMZQEX2P2E8QVQGSCCRX
title: Upgrade Electron 39 → 45.2.1
status: in-progress
priority: high
labels:
  - electron
workstream: WS33
workstreamId: WS33-2
dependsOn:
  - 01M6EFMDADBZ8K0AGFEN0YWJV1
order: 0
created: '2026-11-02T15:56:53.619Z'
updated: '2026-11-02T17:45:58.377Z'
---
## Why

Electron 39 is end-of-life and has open sandbox and protocol-handler advisories. The probe (WS33-1) picked **45.2.1** (Chromium M156, Node 24.22, supported to about 2027-04-27) and found no blocker. Full table: `spec-electron-upgrade`.

## Scope

**Dependencies**
- `electron` → `45.2.1`, **exact pin** until WS33-3 passes.
- `better-sqlite3` → `^13.0.3`. 12.9 uses raw V8 APIs and has no Electron 44/45 support; 13 is N-API. Keep the `postinstall` `@electron/rebuild --only better-sqlite3` for this pass. Check `@types/better-sqlite3`.
- **No change:** `node-pty` 1.1 (already N-API), `@electron/rebuild` (4.2.1 is latest), `electron-builder` 26.18, `electron-vite` 5.0 (6.x is WS33-10).

**Code changes (spec §2.1)**
- **A1:** `src/main/ipc/windowHandlers.ts:61-68`: `await` the now-async `clipboard.writeText` / `readText` (check the exact Electron 44 signatures).
- **A2:** Linux title bar now follows the native layout. Replace the hard-coded `pr-[100px]` / `pr-[138px]` in `TopMenu.vue:81-84` with `env(titlebar-area-x)` / `env(titlebar-area-width)`; check `PopoutShell.vue`'s right-aligned controls.
- **A3:** `roundedCorners` now defaults to true on Linux. Visual check; opt out only if the header clips.
- **A4:** Dialogs now default to Downloads. Give `dialog:openFolder` and Open Workspace (`projectHandlers.ts:308`, `:337`) a `defaultPath` (last-used folder or PM root, falling back to home).
- **A5:** macOS notifications need signing, and our Mac builds are unsigned. Handle `failed` on the `Notification` in `familiar/notifier.ts` and `familiar/uptime.ts`: log it to diagnostics and fall back to the in-app notice and tray.
- **A6:** Electron 42+ no longer downloads its binary in `postinstall`. Confirm `electron-vite dev` finds the binary after a clean `npm ci`; if not, add the `install-electron` step to `postinstall`.

**Security**
- WS33-8 (Preview popups + permission scoping) is a pre-existing gap and lands separately. Don't duplicate it here, but re-run its Done-when checks on 45 once both are in.
- Re-check `webPreferences` on every window and view (`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`). Re-check the `kleron-artifact://` and `kleron-widget://` scheme privileges against the fixed CORS advisory.

**Preview/CDP**
- Run the headless Electron CDP smoke harness (snapshot, screenshot, click/type/scroll, console/network readback, artifact screenshot) before GUI testing.

## Done when

- `npm run lint && npm run typecheck`, `npx vitest run` green.
- `npm audit` shows no `electron` / `extract-zip` findings.
- No deprecation warnings on boot other than sync `safeStorage` (WS33-9 tracks that, and it must land before Electron 46).
- App boots in dev and packaged (test the packaged tree from /tmp; see the asar false-pass memory note), with chat, terminal, git, preview, artifacts, widgets, the editor's LSP, speech I/O and Familiar notices all working.
- Version bump in its own commit if this lands as a minor.

Platform-by-platform verification is WS33-3.
