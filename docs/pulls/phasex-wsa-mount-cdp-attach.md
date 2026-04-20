# Phase X WS-A — Mount WebContentsView + wire CDP debugger attach

**Branch:** `phasex/wsa-mount-cdp-attach` → `main`
**Card:** [Mount WebContentsView + wire CDP debugger attach with lifecycle invariants](https://www.notion.so/33c735a359b2817a977ae2c1155f2197)
**Phase:** Phase X — Builder Mode (sub-phase X.0, WS-A: Preview Session Layer)

## Summary

Hardens the Spike 1 mount + CDP attach primitive into the real `PreviewSessionManager`. The moment `start()`'s URL detector resolves a localhost target, a `WebContentsView` is constructed with the security boundary intact (sandbox + contextIsolation, no preload), added to the parent window's contentView tree, navigated to the detected URL, and the Chrome DevTools Protocol debugger is attached at version 1.3 before the session flips to `ready`. The `setBounds` / `setVisible` / `sendCommand` stubs become real implementations, the renderer's `BuildCanvasRegion` measures itself with a ResizeObserver and pushes the rect on every layout change, and the `BuildRunButton` becomes a real Run / Stop control wired through the new `builder:preview:*` IPC channels.

Per the card spec, all production-grade cleanup hardening (idempotency guards, force-detach timeout, `close` / `before-quit` hook integration) is **explicitly reserved for the next WS-A card** and is not in this PR. The basic detach → removeChildView → close ordering required for `stop()` to function today is implemented inline in `disposeView` with `isDestroyed()` guards on every step.

## Commits

1. **feat(builder): mount WebContentsView and attach CDP debugger in PreviewSessionManager** — Adds `mountSessionView`, real `setBounds` / `setVisible` / `sendCommand` implementations, and `disposeView` for the basic teardown ordering. Cleanup hardening is left for the next card.
2. **feat(builder): expose preview lifecycle IPC and preload bindings** — Adds `builder:preview:create / start / stop / list / setBounds / setVisible / sendCommand` channels alongside the existing `detectSupport`, plus the `builder:preview:event` push channel that forwards the manager's lifecycle EventEmitter into the renderer (idempotent install). Main bootstrap injects the `BrowserWindow` via `attachWindow` once `createWindow` has run.
3. **feat(builder): wire BUILD canvas + Run button to preview lifecycle** — `previewSessions` Pinia store subscribes to `builder:preview:event` during App mount and reduces lifecycle pushes into a local sessions list. `BuildCanvasRegion` measures itself with a ResizeObserver and pushes bounds on every layout tick. `BuildRunButton` flips between Run and Stop based on the active session's status.
4. **fix(builder): deep-clone create options before crossing IPC boundary** — Discovered during manual UAT: Pinia / Vue reactive proxies do not survive Electron's structured clone, surfacing as "An object could not be cloned" the moment Run was clicked. `JSON.parse(JSON.stringify(...))` strips the proxy without dragging in a `toRaw` dependency.

## Files Changed

- `src/main/builder/PreviewSessionManager.ts` — Adds `WebContentsView` + `BrowserWindow` imports; new `parentWindow` field + `attachWindow()` injector; extends `InternalPreviewSessionRecord` with `view`, `lastBounds`, `lastVisible`; URL-detected callback now awaits `mountSessionView` before flipping to `ready` (and calls `failSession` with new `mount-error` reason on failure); replaces `setBounds` / `setVisible` / `sendCommand` `notImplemented` stubs with real implementations (all `isDestroyed`-guarded); adds private `mountSessionView` (constructs the view with sandbox + contextIsolation + no preload, adds to contentView tree, applies cached bounds + visibility, `loadURL`, `debugger.attach('1.3')`); adds private `disposeView` (detach → removeChildView → close, all `isDestroyed`-guarded); `stop()` calls `disposeView` before killing the dev-server PTY.
- `src/shared/builder/preview.ts` — Adds `'mount-error'` to the `PreviewFailureReason` discriminated union.
- `src/main/ipc/builderPreviewIpc.ts` — Adds `create / start / stop / list` invoke handlers, `setBounds / setVisible` send handlers (fire-and-forget — they're called every layout tick), `sendCommand` invoke handler, and the `builder:preview:event` push forwarder (idempotent install via `forwardingInstalled` flag, listens to `session:changed / url-detected / crashed / failed`). Now takes a `getMainWindow` callback instead of being called bare.
- `src/main/index.ts` — Imports `getPreviewSessionManager`, passes `() => mainWindow` into `registerBuilderPreviewHandlers`, and calls `getPreviewSessionManager().attachWindow(mainWindow)` after `createWindow` returns so the manager has the parent window for `addChildView`.
- `src/preload/index.ts` — Exposes `builderPreviewCreate`, `builderPreviewStart`, `builderPreviewStop`, `builderPreviewList`, `builderPreviewSetBounds`, `builderPreviewSetVisible`, `builderPreviewSendCommand`, and `onBuilderPreviewEvent` on `window.api`. `setBounds` / `setVisible` use `ipcRenderer.send` instead of `invoke` since they're called on every layout tick and the round-trip latency would be wasted.
- `src/preload/index.d.ts` — Type declarations for the new `window.api.builderPreview*` methods.
- `src/renderer/src/App.vue` — Imports `usePreviewSessionsStore` and calls `previewSessionsStore.subscribeEvents()` during the existing `onMounted` hook so lifecycle events from main start flowing as soon as the renderer boots. Idempotent.
- `src/renderer/src/stores/previewSessions.ts` — Adds `eventsSubscribed` + `lastFailure` to state; new `subscribeEvents` action installs the event listener exactly once and snapshots `builderPreviewList` to handle renderer reloads while main keeps running; new `applyEvent` reducer discriminates on event type and updates `sessions[]` (drops sessions transitioning to `stopped` so the empty state can render); new `upsertSession`, `createAndStart` (deep-clones the payload to dodge structured-clone issues), and `stop` actions; new `sessionForProject` getter.
- `src/renderer/src/components/build/BuildCanvasRegion.vue` — Computes `activeSessionId` for the currently-open project and pushes its bounds every time the canvas div resizes (via `ResizeObserver`), the window resizes, or the active session changes. On unmount and on session swap, calls `setVisible(false)` on the previous session so the native overlay does not bleed through to other top tabs while the dev-server PTY and CDP attach stay alive in main.
- `src/renderer/src/components/build/BuildRunButton.vue` — Replaces the toast stub with real `createAndStart` / `stop` calls. Flips between Run and Stop based on the active session's status. Run is never blocked by mode (resolved OQ#2) — only by the absence of a detected dev command. Uses the project path as the worktreeId until the worktree integration card lands.
- `src/renderer/src/views/Build.vue` — Updates the placeholder text inside `BuildCanvasRegion` from "WebContentsView mounts here once the next WS-A card lands" to "Starting preview…" — the embedded view physically covers this slot once mounted, so the fallback now only flashes briefly during the `starting` window before URL detection resolves.

## What's not included (deferred to other Phase X cards)

- **Cleanup-ordering hardening** — separate "Wire cleanup ordering with lifecycle invariants" card (next in WS-A queue). The full force-detach timeout, idempotency stress-testing, and `mainWindow.on('close')` / `app.on('before-quit')` / `worktree:closing` hook wiring lands there. `disposeView` in this PR does the basic ordering today so `stop()` works, but the production hardening is intentionally out of scope per the card's "Notes" field.
- **Spike removal** — `src/main/spike/builderSpike.ts` and its three IPC handlers in `src/main/index.ts` are left in place. The cleanup-ordering card will remove them once both this PR and that one have landed.
- **Sleep / wake + concurrent-session cap** — separate card. `sleep` / `wake` remain `notImplemented` stubs.
- **Manual URL entry fallback** — when the URL detector watchdog fires, the renderer should let the user paste a URL directly. Reserved for a follow-up card.
- **`builder.maxConcurrentPreviews` / `builder.devCommand` settings** — land alongside the cards that consume them.
- **HMR websocket tap** (`src/main/builder/hmrWebsocketTap.ts`) — separate WS-A card; consumed by WS-D's apply state machine, not by this card.

## Validation

- ✅ `npm run typecheck` (node + web): clean
- ✅ `npm run build`: clean — main, preload, renderer all build
- ✅ Lint: 0 new errors in any new or modified file (375 pre-existing errors in unrelated files are untouched and pre-date this branch)
- ✅ **Manual UAT against a real Vue/Vite worktree**: opened a Vue project in AllUrBase, clicked Run in BUILD, the embedded preview appeared in the canvas region, then from DevTools:
  ```js
  const [s] = await window.api.builderPreviewList()
  const r = await window.api.builderPreviewSendCommand(s.id, 'Page.captureScreenshot', {
    format: 'png'
  })
  console.log('base64 length:', r.data.length)
  // → base64 length: 49580
  ```
  Confirms mount + `loadURL` + `debugger.attach('1.3')` + CDP screenshot round-trip end-to-end.

## Test Plan

- [ ] **Mount happy path**: Open a Vue/Vite project, click **Run** in the BUILD tab. Confirm the dev-server PTY spawns, the URL is detected, and the embedded `WebContentsView` appears positioned over the canvas region. The canvas tracks layout changes (resize the window, toggle the file explorer, drag the terminal panel handle) — the embed should follow.
- [ ] **Debugger attach**: After Run, in the renderer DevTools console run `(await window.api.builderPreviewList())[0].debuggerAttached` — should be `true`.
- [ ] **CDP screenshot round-trip**:
  ```js
  const [s] = await window.api.builderPreviewList()
  const r = await window.api.builderPreviewSendCommand(s.id, 'Page.captureScreenshot', {
    format: 'png'
  })
  console.log('base64 length:', r.data.length)
  ```
  Should print a multi-thousand character length and not throw.
- [ ] **Security boundary preserved**: In the renderer DevTools console, evaluate `(await window.api.builderPreviewSendCommand((await window.api.builderPreviewList())[0].id, 'Runtime.evaluate', { expression: 'typeof window.api' })).result.value` against the embedded view — should be `'undefined'`. The preview must not have access to AllUrBase's preload bridge.
- [ ] **Visibility on tab switch**: With a preview running in BUILD, switch to CHAT or CODE. The embedded view should disappear (no native overlay bleeding through). Switch back to BUILD — it should reappear at the correct position.
- [ ] **Stop tears the view down**: Click **Stop** while a preview is running. Confirm the view vanishes, the dev-server PTY is killed, and `(await window.api.builderPreviewList()).length === 0`.
- [ ] **Project switch hides previous preview**: With a preview running, open a different project. The previous project's embedded view should not bleed through into the new project's BUILD shell (subset model — the tab strip is keyed on `projectRoot`).
- [ ] **`isDestroyed` guards**: Click Run, then immediately close the AllUrBase window. The app should quit cleanly with no "not responding" hang and no orphaned renderer processes. (The full cleanup-hardening pass is the next card; this checks that the basic guards in `disposeView` hold.)
- [ ] **Mount failure surfaces**: With no project open or with a non-existent dev command, click Run — the toast should display the failure reason rather than silently swallowing the error.
- [ ] **Pinia proxy regression**: Confirm the IPC payload deep-clone fix holds — clicking Run on a freshly opened project should not throw "An object could not be cloned" at the IPC boundary.

## Reviewer notes

- The mount path is wired _inside_ the URL-detected callback in `start()` rather than as a separate IPC entry point. This keeps the state machine linear: the session never reaches `ready` until the view is mounted _and_ the debugger is attached, so downstream consumers (WS-C's picker, WS-D's edit engine) can rely on `status === 'ready'` as their gate without checking `debuggerAttached` separately.
- `setBounds` / `setVisible` use `ipcRenderer.send` (fire-and-forget) rather than `invoke` because they fire on every ResizeObserver tick. Round-tripping a Promise on each layout change would burn renderer ↔ main latency for no gain — bounds updates are intentionally eventually consistent.
- The deep-clone in `createAndStart` is a small but load-bearing fix: Pinia state is wrapped in a Vue `Proxy`, and Electron's structured-clone serializer chokes on it (observed during manual UAT as "An object could not be cloned"). `JSON.parse(JSON.stringify(...))` is sufficient since `CreatePreviewSessionOptions` is a plain data shape with no `Date` / `Map` / function fields.
- `disposeView` lives next to `mountSessionView` inside the manager so the _construction_ and _destruction_ of the view are visually adjacent. The next card will likely lift this into a small private helper class once the force-detach timeout and idempotency state make it more than ten lines.
- The `builder:preview:event` forwarder is installed exactly once via the `forwardingInstalled` module-level flag so HMR / re-registration during dev does not stack listeners on the manager. The same idempotency pattern is mirrored in the renderer's `subscribeEvents` action.
