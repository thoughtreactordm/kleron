---
title: 'Spec: Electron upgrade (39 → 45)'
created: '2026-11-02T17:33:55.004Z'
updated: '2026-11-02T17:33:55.004Z'
---
# Spec: Electron upgrade (39 → 45)

> **Status:** probe complete (WS33-1, 2026-11-02). Research only, no upgrade commits. Feeds WS33-2 (upgrade) and WS33-3 (verify on Linux, macOS, Windows).
> **Verdict: GO on Electron 45.2.1.** No blocker found. The required code changes are small: one clipboard IPC, a better-sqlite3 major bump, and Linux title-bar spacing. One deprecation (sync `safeStorage`) must be handled before Electron 46.

## 1. Target

| | Today | Target |
|---|---|---|
| Electron | 39.8.10 (last 39.x, unsupported) | **45.2.1** (latest stable, released 2026-10-20) |
| Chromium | M142 | **M156** (156.0.8078.48) |
| Node | 22.20 | **24.22.0** |
| V8 | 14.2 | 15.6 |
| End of support | ended | **2027-04-27** (tentative) |

**Why 45 over 44.** 44.10.1 reaches end of support on 2027-03-02, only about 8 weeks before 45 does, and every 45-only breaking change is either a no-op for us or a deprecation (see table). Skipping 44 saves one upgrade cycle. 45.2.x is young, so pin an exact version (`"electron": "45.2.1"`) until WS33-3 passes.

**Next horizon.** Electron 46 is due 2027-01-05 (tentative) and **removes** the sync `safeStorage` methods (row C1). Handle that in a follow-up card before taking 46.

## 2. Breaking changes 40 → 45 that touch Kleron

The code audit covered every item in Electron's breaking-changes doc for 40–45. Items with no hit in `src/` are listed in §2.2.

### 2.1 Actionable

| # | Ver | Change | Affected file | Fix |
|---|---|---|---|---|
| A1 | 44 | `clipboard` read and write methods are rearchitected on the W3C Clipboard API and **return Promises** | `src/main/ipc/windowHandlers.ts:61-68`: `clipboard:writeText` writes, then reads back synchronously to verify; `clipboard:readText` returns `clipboard.readText()` | `await` both calls (the handlers are already `ipcMain.handle`, so the preload API is unchanged). Check the exact 44 signatures for `readText`/`writeText` in the API docs during WS33-2. The renderer uses `navigator.clipboard` (`utils/clipboard.ts`, `useProviderAccounts.ts`), which is unaffected. |
| A2 | 43 | WCO follows the **native title-bar layout on Linux** (controls may sit on the left), so apps should use `env(titlebar-area-x/width)` | `src/renderer/src/components/TopMenu.vue:81-84` hard-codes `pr-[100px]` (Linux) / `pr-[138px]` (Windows). Overlay comes from `WindowManager.ts:193-195` and `PopoutWindowManager.ts:76-79` | Replace the fixed right padding with `env(titlebar-area-x)` / `env(titlebar-area-width)` on the header (Tailwind arbitrary values), and check `PopoutShell.vue`'s right-aligned buttons the same way. Verify on GNOME with left-hand buttons and on KDE. |
| A3 | 43 | `roundedCorners` now works on Linux and **defaults to true** | Main window (`titleBarStyle: 'hidden'`) and popouts (`frame: false`) | Visual check only. Rounded corners are probably wanted; set `roundedCorners: false` only if the header or overlay corners clip. |
| A4 | 43 | Open and save dialogs **default to Downloads** instead of the OS-remembered last directory | `src/main/ipc/projectHandlers.ts:308-313` (`dialog:openFolder`, `defaultPath: opts?.defaultPath` is often undefined) and `:337-340` (Open Workspace, no `defaultPath`) | Pass a sensible `defaultPath`: last-used folder (persist it) or the current PM root, falling back to home. `artifactHandlers.ts` already passes a bare filename, which is fine. |
| A5 | 42 | **macOS notifications require code signing**; unsigned apps get a `failed` event | `src/main/familiar/notifier.ts:69-77`, `src/main/familiar/uptime.ts:99-101`. Mac builds are unsigned (`electron-builder.yml`: `identity: null`) | Add `n.on('failed', …)` → record it in diagnostics and fall back to the in-app notice and tray. Otherwise Familiar notices disappear silently on macOS until signing lands (WS16). |
| A6 | 42 | `electron` **no longer downloads itself in `postinstall`**. The binary downloads on the first run of the `electron` bin; `ELECTRON_SKIP_BINARY_DOWNLOAD` is dropped; use `install-electron` | Dev launch via `electron-vite dev` resolves `require('electron')` → `path.txt`; CI `npm ci` | Verify that `electron-vite dev` gets a binary on a clean `npm ci` (it calls the path from the module, not the bin). If it doesn't, add `npx install-electron` (or the documented script) to `postinstall` before the better-sqlite3 rebuild. This also retires the extract-zip hang workaround (memory: electron-extract-zip-hangs) and the `extract-zip` traversal advisory. |
| C1 | 45 | Sync `safeStorage.isEncryptionAvailable/encryptString/decryptString` are **deprecated; removed in 46** | `src/main/services/SecretsService.ts:40-48`. The whole `SecretsService` surface is sync, with about 15 sync call sites (`index.ts:222`, `secretsHandlers.ts`, `settingsHandlers.ts:50`, `familiarHostMain.ts`, `FamiliarHost.ts:327`, `ClaudeStreamSession` via `environment.ts:175`, `providers/resolve.ts`, `decision/index.ts`, `providerUsageHost.ts`, `giphyHandlers.ts`, `github.ts`) | **Not needed for 45** (warning only). **WS33-9**, before 46: decrypt all secrets once at boot with `decryptStringAsync` into an in-memory cache and keep `get()` sync over that cache; make `set()` async (`encryptStringAsync`) and update its two IPC callers. This avoids rippling `async` through every reader. |

### 2.2 Checked, no impact

| Ver | Change | Why it doesn't touch us |
|---|---|---|
| 45 | Sandboxed preloads lose `Buffer`, `setImmediate`, `clearImmediate`, and the `events`/`timers`/`url` shims; `ipcRenderer`/`process` use a native EventEmitter | Main and popout windows are `sandbox: true`, so this applies. But `src/preload/index.ts` and `preview.ts`, their runtime imports (`@shared/preview/types.ts`, `insights.ts`) and `@electron-toolkit/preload` use none of them. The toolkit's `ipcRenderer.once(...)` *method* is kept; only the static `events.once` helper is gone. Smoke-test preload boot anyway. |
| 45 | `window.open()` children of unsandboxed windows get their own sandboxed process | Every `setWindowOpenHandler` returns `deny` (Main, Popout, Artifact). The renderer's `window.open(url,'_blank')` callers ignore the return value and `window.opener`. |
| 45 | Screen capture is reported as `display-capture`, not `media` | `WindowManager.ts:280-287` allows `media` for the mic only (`useAudioRecorder.ts:45`, `{ audio: true }`). No screen capture, no `desktopCapturer`. |
| 45 | `chromeMediaSource:'desktop'` rejects WebContents IDs | Not used. |
| 45 | Subframe workers need `nodeIntegrationInSubFrames`; extension-frame preload scoping | Node integration is off everywhere; no extensions. |
| 45 | ASAR file descriptors usable only through `fs` | The only `fs.openSync` is `DiagnosticsLog` on `userData/logs/diagnostics.jsonl`. Native modules and LSPs are `asarUnpack`ed. |
| 45 | `contentTracing` heap profiling removed, Perfetto output | Not used. |
| 45 | `document.requestStorageAccessFor` disabled | Not used. |
| 44 | `clipboard` removed from the renderer | The renderer already uses `navigator.clipboard`; Electron's clipboard is main-only. |
| 44 | macOS 13+ required; ia32 and armv7l dropped; ANGLE static | Mac target is arm64; Windows and Linux are x64. **Release note:** macOS 12 users lose support. |
| 44 | Unity removed (`isUnityRunning`); `setBadgeCount` stays | `WindowManager.ts:425-428` calls `app.setBadgeCount` unguarded, which still works. |
| 44 | Login-item `openAsHidden` / `wasOpenedAsHidden` / `restoreState` removed | `loginItem.ts` already avoids them (it reads `wasOpenedAtLogin`, which remains). |
| 44 | `select-client-certificate` `webContents` may be null; `net.request` navigate-mode rule | Not used. |
| 43 | `NativeImage.toBitmap` colour space; `chrome.scripting` CSS; Linux `showHiddenFiles` removed | Not used. |
| 42 | Offscreen DSF 1.0; `clearStorageData` `quotas` removed; `createFromNamedImage` array | Not used. |
| 41 | PDFs render in the same WebContents | No PDF-specific WebContents logic. Preview of a PDF just works in-frame. |
| 41 | Cookie `changed` cause values | Not used. |
| 40 | Renderer clipboard deprecated; dSYM archive format | N/A. |

### 2.3 Security notes surfaced by the audit (not caused by the upgrade) → **WS33-8**

Both gaps exist on Electron 39 today, and upgrading does not close them. They are tracked as their own card, **WS33-8**, so the fix can land independently of the upgrade.

Root cause shared by both: dev-server Preview sessions mount on the **default session** (`PreviewSessionManager.ts:372`, `:1499-1504`; only `static`/artifact sessions get a partition). That is the same session as Kleron's own renderer and the `kleron-widget://` iframes.

- **Preview has no window-open handler.** `PreviewSessionManager.ts:1488-1506` creates the WebContentsView for the user's (untrusted) dev server. Nothing calls `setWindowOpenHandler` on it, and the app-wide `web-contents-created` hook in `ArtifactViewService.ts:190-197` only covers artifact partitions. A `window.open` or `target=_blank` on the previewed page therefore opens a real Electron `BrowserWindow`. This is exactly the surface of GHSA-hq2x-r82h-9wj4 and GHSA-gr2m-v5gq-v685. **Fix (WS33-8):** an app-wide `web-contents-created` catch-all that gives every webContents an `openExternal`-then-`deny` handler; per-window handlers still override it.
- **Permission grants are session-wide.** `WindowManager.ts:280-287` installs request and check handlers on the default session that grant `media` (camera **and** mic) and `clipboard-sanitized-write` without looking at the requester (`_wc` unused). Any page in Preview, and any widget iframe, therefore gets camera and mic access silently. **Fix (WS33-8):** grant only to the main window and popouts whose requesting origin is `rendererOrigin()`, deny everything else, and log non-Kleron denials to diagnostics. Decision: Preview pages never get a silent media grant; a per-origin prompt would be a separate card if ever wanted.
- **Landed (WS33-8):** `window/webContentsPolicy.ts`, installed at app-ready before any window, holds the popup catch-all and the default-session permission handlers. The decision is the electron-free `window/permissionPolicy.ts` (unit-tested). It requires a Kleron webContents, the renderer origin, and the main frame. No shipped widget uses `media`, so there is no `kleron-widget://` exception. Denials to non-Kleron origins are logged once per origin and permission as `permission:denied` (debug).
- **Considered, deferred:** moving dev-server Preview onto its own partition would isolate cookies, storage and policy entirely, but it changes login and storage behaviour for user apps and interacts with WS18 CDP readback. It's a follow-up option, not part of WS33-8.
- **Custom schemes.** `kleron-artifact://` and `kleron-widget://` both register `standard, secure, supportFetchAPI, corsEnabled, stream`. The handlers read files directly (no `net.fetch`), with path confinement, and send no `Access-Control-*` headers, so CORS blocks cross-origin `fetch` once the Electron fix for GHSA-j84w-jfhq-vhvj is in. The handlers don't check the request origin; a `request.headers` origin check is optional hardening and out of scope here.

## 3. Native modules

| Module | Today | ABI model | Plan |
|---|---|---|---|
| `better-sqlite3` | 12.9.0, rebuilt in `postinstall` via `@electron/rebuild --only better-sqlite3` | **Raw V8 API.** 12.10.1 had to fix V8 external-API use for Electron 42, 12.11.x added 42/43 prebuilds, and nothing on 12.x mentions 44/45. 12.9 will very likely **fail to compile** against Electron 45's V8 15.6 headers. | **Bump to `^13.0.3`.** 13.0.0 is the first **N-API** (node-addon-api) release, so it is ABI-stable across Node and Electron, ships prebuilt binaries inside the package (no `prebuild-install`), and falls back to node-gyp. No breaking API changes are listed (it adds `db.explain()` and `stmt.toString()`, and fixes `SqliteError` cross-realm). Keep the `postinstall` rebuild for the first pass (a source build against Electron headers is harmless with N-API), then consider dropping it once the bundled prebuild loads in Electron on all three OSes. Check `@types/better-sqlite3` compatibility. Note: 12.12's Electron-43 Linux prebuilds needed glibc ≥ 2.41; confirm 13's Linux prebuild glibc floor against our AppImage/deb baseline in WS33-3. |
| `node-pty` | 1.1.0 | **N-API** (`binding.gyp` uses `node-addon-api`) | **No change required.** Ships prebuilds for darwin-arm64/x64 and win32-arm64/x64 (with `spawn-helper` on darwin); Linux compiles via node-gyp at install. `electron-builder.yml` excludes `prebuilds/**` and relies on electron-builder's `npmRebuild` to produce `build/Release/` (including `spawn-helper` and ConPTY bits). Because it is N-API, the Electron major doesn't matter. WS33-3 must still exercise the macOS `spawn-helper` path and Windows ConPTY in a **packaged** build (test from `/tmp`, per memory asar-unpacked-test-false-pass). |
| `@electron/rebuild` | ^4.0.3 (lock 4.2.1) | — | Already latest (4.2.1). No change. |

## 4. Tooling

| Tool | Today | Needed for 45? | Plan |
|---|---|---|---|
| `electron-vite` | 5.0.0 (vite 7.3) | **No.** Its Electron → transpile-target map ends at 39; for an unknown major it falls back to the newest known entry (`node22.20` / `chrome142`, see `getElectronNodeTarget/ChromeTarget`). That is a conservative syntax target, harmless on Node 24 / M156. v6.0.0 only adds 42–44 targets (still no 45) and its headline is Vite 8/Rolldown, a separate migration with breaking config changes (sub-build config isolation, bytecode compiler rework). | **Stay on 5.0.0** for WS33-2. Optional: set `build.target` explicitly (`node24` / `chrome156`) in `electron.vite.config.ts` to emit modern syntax. electron-vite 6 + Vite 8 is **WS33-10**. |
| `electron-builder` | 26.18.1 | No hard Electron ceiling; it fetches the Electron dist for the version in `package.json` via `@electron/get` and rebuilds natives with `@electron/rebuild`. No release mentions 45, and none mentions a block either. | Keep 26.18.x. WS33-3 proves it on AppImage/deb/snap, NSIS, and dmg (arm64). |
| Node (CI/dev) | CI node 24 | Main process moves 22 → 24, which already matches CI. | No action. Watch for Node 24 deprecation warnings in the diagnostics log. |

## 5. Preview / CDP (WS18)

- Usage is plain CDP 1.3: `debugger.attach('1.3')` (`PreviewSessionManager.ts:1801`), `message`/`detach` events, and the stable `DOM.*`, `CSS.getComputedStyleForNode`, `Accessibility.getPartialAXTree`, `Page.captureScreenshot`, `Page.getLayoutMetrics`, `Runtime.evaluate/callFunctionOn/releaseObject`, `Input.dispatchMouseEvent/dispatchKeyEvent/insertText`, `Emulation.set/clearDeviceMetricsOverride`, plus dynamic `${domain}.enable/disable` and caller-supplied `raw()` methods.
- No CDP or `webContents.debugger` changes appear in the 40–45 breaking-changes doc or the 45 release notes. The M142 → M156 risk is behavioural (event ordering, `Network.enable` caching side effects, screenshot DPR), not API removal.
- **Verify in WS33-3** with the headless Electron CDP smoke harness (memory: headless-electron-cdp-smoke) before GUI testing. Cover snapshot, screenshot, click/type/scroll, console/network readback, and the artifact screenshot path.

## 6. Upgrade plan (input to WS33-2)

1. `electron` → `45.2.1` (exact pin), `better-sqlite3` → `^13.0.3`; `npm ci` on a clean tree and confirm the Electron binary is present (A6).
2. A1: async clipboard in `windowHandlers.ts`.
3. Preview popups and permission scoping are **WS33-8** (§2.3), landing independently. Re-run its checks on 45.
4. A2/A3: title-bar spacing via `env(titlebar-area-*)` on TopMenu and PopoutShell; check rounded corners.
5. A4: dialog `defaultPath`.
6. A5: Notification `failed` fallback.
7. `npm run lint && npm run typecheck && npm run test:run`, then `npm run dev` smoke: chat, terminal (node-pty), DB (better-sqlite3), preview + CDP tools, artifacts, widgets, speech, Familiar notices.
8. Follow-up cards: **WS33-9** async `safeStorage` (C1, must land before Electron 46), **WS33-10** electron-vite 6 / Vite 8.

## 7. Go / no-go

**GO, Electron 45.2.1.** Nothing blocks it. The one hard dependency change is better-sqlite3 → 13 (N-API), which removes the per-Electron-ABI rebuild problem for good. Residual risks: (1) the Electron 42 install-model change interacting with `electron-vite dev` and CI (A6); (2) better-sqlite3 13's Linux prebuild glibc floor; (3) Linux WCO layout (A2). All three are checked in WS33-2/3. Separately, the pre-existing Preview popup and permission gaps (§2.3) are **WS33-8**, which doesn't depend on the upgrade and should land first.

### Sources
- Electron breaking changes: https://www.electronjs.org/docs/latest/breaking-changes
- Electron 45 release: https://www.electronjs.org/blog/electron-45-0
- Release schedule: https://releases.electronjs.org/schedule
- better-sqlite3 releases (13.0.0 N-API): https://github.com/WiseLibs/better-sqlite3/releases
- electron-vite releases and changelog: https://github.com/alex8088/electron-vite/releases
