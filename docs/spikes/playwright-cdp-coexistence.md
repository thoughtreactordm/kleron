# Playwright CDP Coexistence Spike

**Date**: 2026-04-09
**Charter section**: [Phase X — Builder Mode §V8](https://www.notion.so/33c735a359b2810ea927faf1cb8ca009)
**Workstream affected**: [WS-F — Playwright Sidecar](https://www.notion.so/33c735a359b2814da2eaf6209b37b59e)
**Status**: ✅ **All four assertions passed on Path A. Charter §V8 warning resolved.**

---

## What this spike answered

Phase X charter §V8 carried a `[!warning]` flagged 2026-04-09 stating that the WS-F design depends on the unverified assumption that **three CDP consumers can coexist against the same `WebContentsView`'s underlying Chromium target**:

1. The Spike 1 in-process `webContents.debugger.attach('1.3')` (V1)
2. A Playwright sidecar's `chromium.connectOverCDP()` (V8 / WS-F)
3. A detached Chrome DevTools window opened via `webContents.openDevTools({ mode: 'detach' })` (V5 / WS-E)

The charter committed WS-F to verify this against the actual Electron version (`electron@^39.2.6`) before WS-F implementation begins, with a fallback (Path B — separate Playwright-launched browser) if coexistence failed.

**Result**: Path A works. All four assertions pass clean against Electron 39.2.6 + Playwright 1.x + Chromium 142.0.7444.265.

---

## Path taken

**Path A** — single Chromium serves both the embedded preview and Playwright verification:

1. The Electron main process is launched with `app.commandLine.appendSwitch('remote-debugging-port', '0')` before `app.whenReady()`. The `0` value asks Chromium to assign a free port itself.
2. A small isolated `userData` directory is set via `app.setPath('userData', ...)`. After `app.whenReady()`, Chromium writes a `DevToolsActivePort` file into that directory containing the assigned port on the first line and the browser-level WS path on the second.
3. The spike polls for the file (it appears within ~100ms), parses the port, and constructs `http://127.0.0.1:<port>`.
4. The Playwright sidecar (a Node `child_process`) receives this HTTP endpoint via argv and calls `chromium.connectOverCDP(endpoint)`. Playwright internally hits `/json/version`, extracts the `webSocketDebuggerUrl`, and connects.
5. The sidecar enumerates `browser.contexts()[*].pages()` and selects the WebContentsView's page by title (`'AllUrBase Spike Page'`) to disambiguate it from the parent `BrowserWindow`'s host page (which is also a `data:` URL and shows up as a separate target in `/json/list`).

**Path B was not exercised** — Path A succeeded so the fallback is unnecessary.

---

## The four assertions

| #   | Assertion                                                                                                                                                                                                      | Result  | Detail                                                                                                                                                                                                                         |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **Connect** — `chromium.connectOverCDP` succeeds against a `webContents` whose in-process debugger is already attached.                                                                                        | ✅ PASS | Sidecar got a Browser handle, enumerated targets, picked the right page.                                                                                                                                                       |
| 2   | **Coexist** — both consumers can `sendCommand` simultaneously without errors. Main runs `Page.captureScreenshot` while Playwright runs `expect(locator).toBeVisible()` against the same page.                  | ✅ PASS | `sidecar=PASS(visible, text="Hello Spike")`, `main=PASS(10908ch screenshot)`. Both promises resolved cleanly under `Promise.all`. No conflicts, no dropped events, no race.                                                    |
| 3   | **Clean detach** — when Playwright calls `browser.close()`, the V1 `webContents.debugger` session is still alive and main can still `sendCommand`.                                                             | ✅ PASS | After `browser.close()`, `webContents.debugger.sendCommand('Page.captureScreenshot')` returned a 10908-char base64 PNG. The in-process debugger session was completely unaffected by the external client tearing down.         |
| 4   | **Triple-attach** — with detached Chrome DevTools window also open on the same `webContents`, all three CDP consumers active, both `Page.captureScreenshot` and `expect(locator).toBeVisible()` still succeed. | ✅ PASS | `webContents.openDevTools({ mode: 'detach' })` opened the DevTools window successfully. Sidecar reconnected via `connectOverCDP`. Both subsequent operations (main screenshot, sidecar visibility assertion) returned cleanly. |

Raw results JSON is written to `<temp>/allurbase-spike/playwright-cdp-coexistence.json` on each run.

---

## How to reproduce

The spike is self-contained — it does **not** touch `src/main/index.ts` or any production code. From the project root:

```bash
npx electron src/main/spike/playwrightCdpSpike.mjs
```

Requires `@playwright/test` (added as a devDependency for this spike) and the Chromium browser binary (`npx playwright install chromium`).

The spike:

- Spawns a small `BrowserWindow` host
- Mounts a `WebContentsView` pointing at a `data:` URL with a unique title and a `#spike-heading` element
- Attaches the in-process debugger via the Spike 1 pattern
- Discovers the Chromium-assigned remote debugging port from the user-data-dir `DevToolsActivePort` file
- Spawns the sidecar (`playwrightSidecarSpike.mjs`) as a Node child process and drives it via line-delimited JSON over stdio
- Runs the four assertions in sequence
- Writes results to a JSON file
- Tears down in the §V1 invariant order: detach DevTools → kill sidecar (which releases its CDP session) → detach in-process debugger → `removeChildView` → `webContents.close`

The spike obeys all §V1 lifecycle invariants (idempotent cleanup, `isDestroyed()` guards, both `'window-all-closed'` and `'before-quit'` cleanup paths).

---

## Surprises and notes

### `/json/list` exposes every page in the Electron app, not just the WebContentsView

When you flip on `--remote-debugging-port`, Chromium exposes **all** of the Electron process's targets at `/json/list` — the `BrowserWindow`'s host page, every `WebContentsView`, any other windows, plus DevTools targets. The spike's host `BrowserWindow` showed up alongside the spike's `WebContentsView` page. Playwright's `connectOverCDP` returns a Browser handle that sees them all under `browser.contexts()`.

**Implication for WS-F**: when WS-F's `attachLive(previewSessionId)` calls `connectOverCDP`, it must select the right page deterministically. The cleanest hook is the spike's approach: enumerate `browser.contexts()[*].pages()` and match by a stable identifier the host gave the page. WS-A already issues per-preview session IDs; WS-F can use the WebContents `targetId` (read via the in-process debugger's `Target.getTargets`) or just match by the preview's known URL — but URL alone is not enough if multiple previews share the same dev-server URL across worktrees, so an explicit identifier is safer.

### `DevToolsActivePort` is the canonical port-discovery mechanism

There is no Node API for reading the assigned remote-debugging port. Chromium writes the file synchronously after the remote debugging server starts up; in this spike it was present within the first poll iteration (~100ms after `app.whenReady()`). Polling with a 5s deadline and a 100ms tick proved reliable.

The file format is two lines:

```
63688
/devtools/browser/52aef90d-5876-410c-a57e-e4e658c190f6
```

Line 1 is the port; line 2 is the browser-level WS path. The spike only needed line 1 — Playwright auto-discovers the WS URL from `/json/version`.

### The detached DevTools window logs harmless `Autofill.enable` errors

With DevTools attached as the third CDP consumer, the console emitted:

```
Request Autofill.enable failed. {"code":-32601,"message":"'Autofill.enable' wasn't found"}
Request Autofill.setAddresses failed. {"code":-32601,"message":"'Autofill.setAddresses' wasn't found"}
```

These come from DevTools itself probing for CDP domains that Electron's bundled Chromium does not expose. They are noisy but harmless — DevTools renders normally, all other CDP commands continue to work. WS-E should probably filter these out of the Insights strip if they leak through.

### The in-process `webContents.debugger` and the remote port appear to be fully independent CDP sessions

The third assertion is the strongest evidence: Playwright tearing down its connection (`browser.close()`) had **zero effect** on the in-process debugger session. They are not aliases of the same connection — they are separate CDP clients sharing the same underlying Chromium target, and Chromium's CDP server multiplexes them cleanly. The pre-spike concern (cited by [electron/electron#14540](https://github.com/electron/electron/issues/14540)) about Electron not supporting "multi-client remote debugging" appears to be either out of date or only applicable to older versions or to a different access path. On Electron 39.2.6 with Chromium 142, all three consumers coexist.

### Sidecar process model

The spike spawns the sidecar with the system `node` binary, not Electron's bundled Node. This matches the WS-F deployment shape (`PlaywrightSidecar` is a Node child_process, not an Electron renderer) and avoids any chance of the sidecar pulling in Electron-only globals. WS-F should follow the same model.

---

## WS-F design implications

**Net: none material — the design in [WS-F's spec](https://www.notion.so/33c735a359b2814da2eaf6209b37b59e) is unchanged.** The "same browser for preview and live verification" line in §V8 is now verified, not assumed.

A few small affirmations / notes for the WS-F implementation:

1. **Bootstrap timing**: `--remote-debugging-port=0` must be set via `app.commandLine.appendSwitch` **before** `app.whenReady()` resolves. WS-A (Preview Session Layer) is the natural owner of this app-startup wiring since it owns preview infrastructure. WS-F consumes the resulting port; it does not configure it.

2. **Port discovery**: WS-A should expose `getCdpEndpoint()` (already specced in WS-F as a dependency) by reading `<userData>/DevToolsActivePort` once at startup, caching the port, and returning `http://127.0.0.1:<port>` to WS-F on demand. The polling logic and the 5s deadline from this spike are good starting values.

3. **Page selection**: when WS-F's `attachLive(previewSessionId)` calls `connectOverCDP`, it must filter `browser.contexts()[*].pages()` by a stable identifier — the spec already mentions `previewSessionId`; the implementation should attach that ID to the WebContentsView page (e.g. via the page title, a meta tag, or a `Target.getTargets` round-trip from main) so the sidecar can find the right page deterministically. URL matching alone is fragile across worktrees that share dev-server URLs.

4. **Cleanup ordering** (charter §V1, now extended by this spike): the order proved by this spike is: **DevTools window close → sidecar kill (which releases connectOverCDP) → in-process `debugger.detach` → `removeChildView` → `webContents.close`**. This matches and concretely confirms the §V1 invariant. WS-F's main-process shutdown sequence should preserve this ordering when stopping the sidecar before WS-A unmounts WebContentsViews.

5. **No Path B fallback work needed** for Phase X v1.0. The "separate browser context" fallback that §V8 conditionally required is no longer in scope.

---

## Verdict

✅ **Charter §V8 `[!warning]` block is removed.** The "same browser for preview _and_ live verification via `connectOverCDP`" architecture is verified against the production Electron version. WS-F can begin implementation against the spec as written.

The charter has been updated via Notion in the same session as this spike.

---

## Files

- `src/main/spike/playwrightCdpSpike.mjs` — main-process spike (self-contained Electron entry)
- `src/main/spike/playwrightSidecarSpike.mjs` — Node child process running Playwright
- `docs/spikes/playwright-cdp-coexistence.md` — this report
- `<temp>/allurbase-spike/playwright-cdp-coexistence.json` — raw run results

The two spike files are throwaway. They live alongside the existing `src/main/spike/builderSpike.ts` and follow the same throwaway-but-honest discipline. They will be removed when WS-F production code lands.
