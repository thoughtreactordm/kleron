---
taskId: 01M6EFMDADBZ8K0AGFEN0YWJV1
title: 'Electron upgrade probe: pick the target major and audit breaking changes'
status: backlog
priority: high
labels:
  - electron
  - probe
workstream: WS33
workstreamId: WS33-1
order: 173
created: '2026-11-02T15:56:45.768Z'
updated: '2026-11-02T15:56:45.768Z'
---
## Why

Kleron is on Electron 39.8.10, the last 39.x release. Electron only supports the newest three majors (currently 43, 44 and 45; latest 45.2.1), so 39 gets no more security fixes. Open advisories that touch our surfaces:

- Popups and windows opened from sandboxed documents don't inherit sandbox restrictions (GHSA-hq2x-r82h-9wj4, GHSA-gr2m-v5gq-v685)
- `<webview>` can enable Node integration in Web Workers (GHSA-9qh4-3jw8-366w)
- File and HTTP protocol handlers allow cross-origin reads without `corsEnabled` (GHSA-j84w-jfhq-vhvj). Relevant to the privileged `kleron-artifact://` scheme.
- Permission requests attributed to the wrong origin (openExternal, HID/USB, pointer lock); SameSite not applied to link-opened windows
- `extract-zip` symlink path traversal in Electron's installer (also see memory note on extract-zip hangs)

Kleron loads untrusted content in Preview (`PreviewSessionManager`, a WebContentsView on the user's dev server) and Artifacts (partition-isolated WebContentsView), so these are real exposure, not theoretical.

## Scope (research only, no upgrade commits)

1. **Pick the target**: 44.x or 45.x. Prefer the newest stable that electron-vite, electron-builder and our native modules support. Record the Node and Chromium versions it ships.
2. **Breaking changes 40 → target**: walk each major's breaking-changes doc and list every item that touches our code. Grep for removed or changed APIs (`webContents`, `WebContentsView`, `session`, `protocol.handle`, `setPermissionRequestHandler`, `BrowserWindow` options, `app` events, `clipboard`, `desktopCapturer`, `nativeTheme`, `utilityProcess`).
3. **Native modules**:
   - `better-sqlite3` 12.9 is rebuilt in `postinstall` via `@electron/rebuild --only better-sqlite3`. Confirm it builds against the target ABI.
   - `node-pty` 1.1. Confirm it's N-API/prebuilt-safe on the target, and check the macOS spawn-helper and Windows ConPTY paths (WS22 platform layer).
4. **Tooling**: `electron-vite` is 5.0.0, while 6.0.0 is out (peer: vite 6/7/8). Decide whether the upgrade needs electron-vite 6. Check `electron-builder` 26.18 supports the target.
5. **Preview/CDP**: note any CDP or `webContents.debugger` changes. The WS18 readback tools depend on them (see the ws18 memory notes and the headless CDP smoke harness).

## Output

A wiki doc `spec-electron-upgrade`: target version, a breaking-change table (item → affected file → fix), native-module plan, tooling plan, and a go/no-go. It feeds the upgrade card.
