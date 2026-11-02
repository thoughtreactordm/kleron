---
taskId: 01M6ENPGYCJYP776QVX4Q8QZHC
title: Lock untrusted Preview pages out of popups and Kleron's permissions
status: todo
priority: high
labels:
  - electron
  - security
  - preview
workstream: WS33
workstreamId: WS33-8
order: 49
created: '2026-11-02T17:42:46.473Z'
updated: '2026-11-02T17:42:46.473Z'
---
## Why

Found by the Electron upgrade probe (WS33-1, `spec-electron-upgrade` §2.3). Both gaps exist on Electron 39 today, and the upgrade does **not** close them. Land this independently, ahead of or alongside WS33-2.

Dev-server Preview sessions mount their `WebContentsView` on the **default session** (`PreviewSessionManager.ts:372`, `:1499-1504`: only `static` sessions get a partition). That is the same session as Kleron's own renderer, so the user's untrusted dev-server page inherits app-level policy.

1. **No window-open handler on Preview.** Main, Popout and Artifact views all `deny` (`WindowManager.ts:289`, `PopoutWindowManager.ts:88`, `ArtifactViewService.ts:190-197`), but nothing covers the Preview view. The app-wide `web-contents-created` hook only matches artifact partitions. A `window.open` or `target=_blank` on the previewed page opens a real Electron `BrowserWindow`. That is the surface of GHSA-hq2x-r82h-9wj4 and GHSA-gr2m-v5gq-v685 (popups not inheriting sandbox restrictions).
2. **Permission handlers ignore who is asking.** `WindowManager.ts:280-287` installs request and check handlers on `mainWindow.webContents.session` (the default session) that grant `media` (camera **and** mic) and `clipboard-sanitized-write` to *any* webContents (`_wc` is unused). So any page shown in Preview gets camera and mic, and clipboard write, with no prompt. The same applies to `kleron-widget://` iframes, which also live in the default session.

## Scope

- **Catch-all popup policy.** Add one app-level `web-contents-created` hook (main process, registered at boot) that gives *every* webContents a default `setWindowOpenHandler`: `openExternal` for `http(s):`, then `{ action: 'deny' }`. Views that set their own handler later still override it. This covers Preview and any future view. Keep the existing per-window handlers; they also run `mailto:` and other logic.
- **Scope the permission grants.** Grant `media` and `clipboard-sanitized-write` only to Kleron's own renderer: the main window and popouts (check `webContents` identity via WindowManager/PopoutWindowManager, **and** that the requesting origin, from `details.requestingUrl` / `requestingOrigin` on the check handler, matches `rendererOrigin()`: `file://` in production, the vite dev URL in dev). Deny everything else, including Preview pages and widget iframes.
  - Decision to record in the spec: should a Preview page ever get mic or camera (e.g. a developer testing a voice app)? Default to **deny**. If wanted later, add a per-origin prompt in a separate card; never a silent grant.
  - Check whether any shipped widget needs `media` (speech widgets?). If one does, grant `kleron-widget://<id>` explicitly instead of the whole session.
- **Error handling.** A denied permission is expected behaviour, not a failure, so there's no toast. Log denials for non-Kleron origins to the diagnostics log (`mainDiagnostics`) at debug level so a confused user can see why their dev app has no mic.
- Unit-test the decision logic as a pure function (origin + permission + webContents kind → allow/deny), kept electron-free so vitest can reach it (memory: vitest-no-electron-stub).

## Out of scope

- Moving dev-server Preview onto its own partition. It's attractive (separate cookies and storage, no default-session policy bleed), but it changes login and storage behaviour for user apps and interacts with WS18 CDP and the network readback. Note it in the spec as a follow-up option.
- Origin checks inside the `kleron-artifact://` / `kleron-widget://` handlers (optional hardening; CORS already blocks cross-origin `fetch`).

## Done when

- In Preview, a test page calling `window.open('https://example.com')` opens the system browser, and no Electron window appears. `window.open('about:blank')` returns `null`.
- The same page calling `navigator.mediaDevices.getUserMedia({ audio: true })` is rejected (`NotAllowedError`), and `navigator.permissions.query({ name: 'microphone' })` reports denied.
- Kleron's own mic (Whisper STT via `useAudioRecorder`) and copy buttons still work in the main window **and** a popout, in both `npm run dev` and a packaged build.
- Artifact views are unchanged (their partition handlers already deny all).
- `npm run lint && npm run typecheck`, `npx vitest run` green.
