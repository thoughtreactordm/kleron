---
title: 'Spec: Preview hardening — previewability, agent reach, lifecycle, glitching'
created: '2026-10-12T02:06:01.439Z'
updated: '2026-10-12T02:06:01.439Z'
status: draft
owner: Michael
workstream: WS18
---
# Spec: Preview hardening

> An audit of the Preview feature (dev-server lifecycle, the `WebContentsView` overlay, CDP readback, and the `kleron_preview_*` MCP tools), plus the decisions and card plan that fix what it found. Second phase of **WS18**; builds on [[spec-agent-driven-preview]] (WS18-1..5), which defined the tool surface this spec repairs.

**Status:** draft. Audited at `cbd7be22` (2026-10-11). Line numbers below are as of that commit. ✓ marks a finding re-read against source; everything else came from the audit pass and should be confirmed by the card that fixes it. *Suspected* marks findings that depend on runtime behaviour nobody has reproduced yet.

---

## 1. Why — the reported symptoms

1. **Agents reach for the preview in projects that aren't web apps** (Electron apps, CLIs, libraries) and end up spawning native windows or random processes.
2. **Agents can't use the preview unless the user has the panel open**, and they have no way to open it themselves.
3. **Glitching**: the native view is misaligned, paints over the wrong tab or over menus, or lingers after it should be gone. It also feels sluggish.

## 2. Root causes

### 2.1 Nothing decides "is this project previewable?"

- ✓ The standing Claude prompt steer (`ClaudeStreamSession.ts:154-162`) is gated only on `agents.preview.control` (`:262-264`). It tells every session to "make sure a preview is running", whatever the project. Kleron, an Electron app, gets it too.
- `detectSupport` (`previewSupportDetection.ts`) has no native-app class. It has no `electron` / `electron-vite` / `electron-forge` / `tauri` check, and `electron.vite.config.*` is missing from `VITE_CONFIG_NAMES` (`:38-45`). Kleron itself classifies as `full` / `vue-vite` with `npm run dev`.
- Any `package.json` with a `dev`, `start` or `serve` script falls through to `node-server` and keeps its command (`:275-286`). Detection was deliberately never a run gate (`:13-16`).
- ✓ `kleron_preview_start` refuses only when there is no dev command (`kleron-tools/preview.ts:140`). `start` and `status` return no `ProjectSupport`, so an agent can't tell "nothing to preview".
- ✓ The agent targets the **PM root** (`getCurrentProjectPath` → `getPmRoot`, `services/projectState.ts:80`). The panel targets the **active repo** (`usePreviewRoot.ts`). In a kleron + kleron-site workspace, an agent working on kleron-site starts Kleron's Electron app.

### 2.2 Agents can't open the panel, and an unopened preview can't paint

- No tool or broadcast reveals the Preview panel. `kleron_open_doc` already has the pattern: `broadcast(KLERON_OPEN_DOC_CHANNEL)` (`wiki.ts:139`) → `useWikiOpenHandlers` → `layout.ensurePanel('wiki')`.
- An agent-started session with no panel mounts its view at **0×0** (`PreviewSessionManager.ts:1222`). Chromium paints nothing, so `Page.captureScreenshot` hangs to the 8 s timeout and then returns a stale retained frame or a "panel is closed" error.
- ✓ `start()` returns while the session is still `starting`, with `url: null` (`PreviewSessionManager.ts:268-270`, `:453`). The steer promises it "returns its URL". Every other tool requires `ready`, so the agent's next call gets "No live preview is running".
- `start()` is a no-op for a `sleeping` session (`:279`). The concurrency cap is 1, so the second session sleeps the first. Every tool then reports "not running".

### 2.3 The Preview panel never adopted the Artifact panel's fixes

`useArtifactView.ts` already solves the overlay problems. `PreviewPanel.vue` predates it and has none of that work:
- ✓ It has no `onDidVisibilityChange`, so a backgrounded Preview tab paints over the active sibling tab.
- ✓ Bounds updates have no dedupe, no rAF batching and no heartbeat, so translation-only moves (a sash drag, a neighbouring group closing) strand the view (`PreviewPanel.vue:620-632`, `:686-691`).
- ✓ Session removal or a repo switch never hides the old view: the branch at `:655-657` is empty.
- There are two visibility writers. `reportVisibility(true)` on id or `ready` changes races `useWebviewScreenSwap`'s overlay hide, so the view can re-show over an open dropdown or modal.
- ✓ There is no pop-out guard. Views attach to the main window's `contentView`; `useArtifactView.ts:60-69` refuses to mount in a pop-out for exactly this reason.

## 3. Decisions

**D1. Previewability is a first-class result.** Extend `ProjectSupport` with `previewable: 'web' | 'unknown' | 'native' | 'none'` and a human `reason`.
- `native`: Electron (`electron`, `electron-vite`, `electron-forge`, `electron-builder`) or Tauri (`@tauri-apps/*`, `src-tauri/`) deps. The dev command launches a native window that Kleron can't render.
- `web`: a recognised web framework or bundler (Vite, Next, Nuxt, Astro, SvelteKit, …).
- `unknown`: there is a script, but no web signal.
- `none`: no command at all.
- Native wins over web when both are present: an electron-vite renderer usually needs its preload and won't run standalone.

**D2. Agents only start previews they can trust.** `kleron_preview_start` runs when the target folder has a **user-saved preview config** (the user chose the command), or when detection says `web`. Otherwise it refuses with an `isError` result that names the classification and the reason, and says the user can configure a preview command in Settings → Preview if they want one.

**D3. The steer follows previewability.** The standing steer is added only when the target folder is `web` or has a saved config. Tool descriptions say "web app" explicitly. That covers non-Claude brands, which follow tool descriptions rather than the steer.
- The steer is computed at session spawn, so a later repo switch can make it stale. The tool-side refusal in D2 is the backstop.

**D4. One target root, resolved the same way in main and renderer.** Move the `resolvePreviewRoot` rule (active repo by default; `preview.defaultCwd: 'pmRoot'` pins the PM root) to a shared helper. Main uses it with `getActiveRepoPath()` / `getPmRoot()`. Palette commands, the Kanban start, the panel and the agent tools all go through it.

**D5. `kleron_preview_start` means "make sure the preview is up and visible".** It is idempotent:
- reuse the target root's session;
- wake it if it is `sleeping`;
- restart it if it is `crashed`;
- otherwise create and start one.
In every case it then **reveals the Preview panel** and **waits for `ready`**, bounded at ~40 s so it stays under the agent CLIs' 60 s tool-call ceiling. It returns `{ url, status, sessionId, previewable }`. If still `starting` at the cap, it returns honestly, with a hint to call `kleron_preview_status`. No separate `kleron_preview_open` tool: calling `start` on a running preview *is* the open.

**D6. Tools that need a painted surface reveal the panel themselves.** `screenshot`, `click` and `type` check visibility and size; if the view is hidden or 0×0 they reveal the panel and wait for a non-zero bounds report before acting. `snapshot`, `console` and `network` don't need paint and never reveal.
- Reveal means activating the Preview tab in its group without moving keyboard focus out of chat.

**D7. Honest errors.** Every "no preview" result is `isError: true`, including console and network. Errors distinguish *not started*, *starting*, *hidden/zero-size* and *crashed*, each with the next action.

**D8. One run token per spawn.** Every `start()` gets a run id. PTY exit, URL-detected and mount callbacks ignore events from a stale run. `failSession` kills the run's PTY. "Leave it running for a manual URL" is dropped until manual-URL mode exists (G1).

**D9. The Preview panel uses the Artifact view's machinery.** Either extract the shared parts of `useArtifactView` (bounds dedupe + rAF + heartbeat, visibility from dockview `isVisible`, zero-size as hidden, `manageVisibility: false`, pop-out refusal) into a composable both panels use, or make `PreviewPanel` call `useArtifactView` directly if its session coupling allows. No second copy of the logic.

**D10. Re-arm CDP consumers whenever the debugger re-attaches.** A re-attach emits a distinct event (or bumps an attach epoch on the session). Readback, Insights and the picker re-enable their domains on it. The debugger also attaches **before** `loadURL`, so first-document console and network events are captured.

## 4. Findings catalogue

IDs are referenced by the cards in §5.

### A. Previewability and targeting (WS18-6)
- **A1** ✓ The steer is unconditional (see §2.1).
- **A2** Detection has no native-app class, and `electron.vite.config.*` isn't recognised.
- **A3** The generic fallback runs any `dev`/`start`/`serve` script (`pickDevCommand`, `:118-123`).
- **A4** ✓ `start` refuses only on a missing command. **A5** `start`/`status` omit `ProjectSupport`.
- **A6** ✓ Agents use the PM root while the panel uses the active repo.
- **A7** Tool descriptions say "the user's project", not "web app". `gate.ts:50` mentions a `kleron_preview_scroll` that doesn't exist.
- **A8** Palette `preview:start` / stop / reload / auto-start use `currentProject.path` (`usePreviewCommands.ts:17-75`), and the Kanban start uses `project.path` (`KanbanCardPopover.vue:579-584`). Neither uses `resolvePreviewRoot`.

### B. Agent reach (WS18-7)
- **B1** There is no reveal-panel channel. **B2** An unopened session mounts at 0×0, so screenshots hang.
- **B3** ✓ `start` doesn't wait for ready. **B4** A `sleeping` session makes `start` a no-op.
- **B5** `readyPreviewSession` picks the first `ready` session, `start` picks the first non-crashed one, and `status` counts `starting` as running. They can disagree, and there's no session parameter.
- **B6** "Not running" from `console`/`network` isn't `isError` (`kleron-tools/preview.ts:348-353`, `:385-390`).
- **B7** The http-agentic curated set has navigate/current/snapshot/console but not start/status (`curatedKleronToolNames.ts:36-39` vs `:85-90`), yet those tools tell the model to call `kleron_preview_start`.
- **B8** The screenshot error blames a closed panel even when the session is only `starting` (`previewScreenshot.ts:125-128`).
- **B9** *Suspected:* `clearKleronToolConversation` drops grants without broadcasting (`conversation.ts:62-68` vs `preview.ts:70-73`), which can leave a stale "agent is driving" indicator.

### C. Session lifecycle (WS18-8)
- **C1** ✓ `failSession` never kills the PTY (`PreviewSessionManager.ts:1553-1568`), so the url-not-detected path leaves the dev server running.
- **C2** A restart from `crashed` spawns a second PTY under the same `preview:<id>` key (`:346-347`). The first run's `onExit` (`:391-429`) can then fail the new run and delete the new registry entry. Its detector can also mount a second view. Fixed by the D8 run token.
- **C3** `wake()` leaves an attached view behind when mounting fails (`:1208-1211` vs the throw at `:1305`).
- **C4** *Suspected:* `wake()` writes `ready` after its await without a status check (`:694-698`), so a racing `stop()` can be overwritten.
- **C5** *Suspected:* a user Stop during mount rejects `loadURL`, then `failSession` reports `crashed` (`:376-382`).
- **C6** A project switch only clears the renderer store (`previewSessions.ts:271-274`). Sessions keep running, and the 5 s retention emit re-upserts them (`:87-117`).
- **C7** Records are never removed (`:181`), and create paths don't reuse an existing session (`previewSessions.ts:120-131`, `KanbanCardPopover.vue:584`).
- **C8** The `render-process-gone` reload has no retry cap (`:1327-1342`).
- **C9** The 500 ms force-detach timers can never fire (`:1433`/`:1479`, `:608-611`). Comments at `:1041`, `:1090-1093` and `:1316-1318` are stale.
- **C10** *Suspected:* only the shell pid gets SIGHUP from node-pty `kill()`. Linux usually takes the job down with it; verify on macOS.
- **C11** The session cap is hard-coded to 1 (`:722-739`). The comment mentions a nonexistent `maxConcurrentPreviews` setting.

### R. Renderer parity (WS18-9)
- **R1** ✓ No tab-visibility handling. **R2** ✓ No bounds dedupe, rAF batching or heartbeat. **R3** ✓ No hide when the session is removed or the repo switches.
- **R4** Two visibility writers. **R5** ✓ No pop-out guard. **R6** Zero size isn't treated as hidden.
- **R7** `sleeping` has no overlay and falls through to an empty hole. A start that throws before a session exists shows nothing.
- **R8** Start, config switch and navigate failures have no `notifyError`. Play with no project returns silently (`PreviewPanel.vue:511-512`).
- **R9** *Suspected:* the last `usePreview()` dispose calls `setBridge(null)` (`usePreview.ts:289-299`), so the picker throws from the palette or `App.vue` once the panel unmounts.
- **R10** Scoped CSS in `PreviewPanel.vue:713-752` breaks the Nuxt UI rule. Move it to utilities and use `PanelEmpty` for every empty and error state.

### E. CDP readback correctness (WS18-10)
- **E1** The re-attach on `did-finish-load` (`:1364-1372`) doesn't re-enable Runtime/Network. Readback re-attaches only on `!collecting` (`previewReadback.ts:72-76`), and Insights' `enable` is a no-op while `state.enabled` (`InsightsBridge.ts:156`). Real only if Electron actually detaches on reload: confirm before fixing. D10 covers it either way.
- **E2** ✓ `cdpTimestampToMs` multiplies by 1000 on `Runtime.consoleAPICalled` / `exceptionThrown` timestamps, which are already epoch ms (`InsightsBridge.ts:302`, `:331`, `:561`). Network timestamps are monotonic seconds, so the feed's sort across categories is wrong.
- **E3** `InsightsBridge.destroy` has no caller (`:236-247`), so listeners and `pendingNetwork` leak per session.
- **E4** Nothing sends `CSS.enable`, so the inspector's computed styles come back `{}`. The comment at `cdp-wrappers.ts:387-388` claims the manager enables it.
- **E5** Readback `detach` never disables domains. The Insights comment saying it does (`InsightsBridge.ts:214-220`) is wrong.
- **E6** A timed-out full-page screenshot returns a *viewport* retained frame (`previewScreenshot.ts:81-84`).
- **E7** The encode ladder can return a buffer over the 1 MB budget (`screenshotEncoding.ts:60-74`).
- **E8** Console frames on line 0 lose their line number (`previewReadbackBuffer.ts:267-268`).
- **E9** *Suspected:* redirects reuse a `requestId` and produce duplicate rows with orphaned pending entries (`previewReadbackBuffer.ts:117-134`, `InsightsBridge.ts:337-342`).
- **E10** The debugger attaches after `loadURL`, so first-document console and network events are lost.
- **E11** *Suspected:* the picker's `isPicking` stays true across navigation (`previewInspectorIpc.ts:167-169`).

### F. Performance (WS18-11)
- **F1** `emitChanged` sends the whole session, base64 JPEG included, every 5 s whether or not anything changed (`:1504-1506`, `:1538-1551`).
- **F2** Retention capture runs for hidden views (`:1523-1528`). A hidden capture can also hang to its timeout.
- **F3** `Network.enable` stays on for the session lifetime whenever `agents.preview.control` is on (the default), and per the WS18 notes that kills the page cache. See open question Q2.
- **F4** Insights sends one IPC per console line or network step, with no batching (`InsightsBridge.ts:461-473`).
- **F5** *Suspected:* `webPreferences` sets no background-throttling policy, so hidden previews may lag on re-show.
- **F6** The picker sends `DOM.describeNode` on every hover highlight, about 30 Hz (`picker.ts:263-273`).

### G. Feature gaps (WS18-12 UI, WS18-13 agent)
- **G1** No manual-URL / attach-to-running-server mode. The url-not-detected error promises one (`:440-441`), but `start()` requires a dev command (`:291-299`).
- **G2** The UI never calls `detectSupport`; the default config is always `npm run dev` (`PreviewConfigService.ts:8-11`). The panel should seed its default from detection and show a "nothing to preview" state for `native`/`none`.
- **G3** No UI wake. `previewWake` is exposed but never called, so Restart spawns a fresh server. Closed by WS18-9's `sleeping` overlay (R7).
- **G4** No port-conflict handling and no health check for a hung server.
- **G5** URL detection takes the first localhost match (`previewUrlDetector.ts:91`). It should prefer framework "Local:" lines and handle `[::1]` (and OSC-8 links, *suspected*).
- **G6** Agent interaction: the settle is load-or-timeout (`PreviewSessionManager.ts:881-887`), so SPA clicks always burn 1.5 s and screenshots 600 ms. There's no `wait_for` (selector / network-idle / paint), no viewport resize or device emulation, no hover or key-press tool (Tab, Escape, arrows), and `type` sends two CDP calls per character even though `insertText` exists (`cdp-wrappers.ts:683-687`).

## 5. Card map

| Card | Title | Findings | Decisions | Depends on |
|---|---|---|---|---|
| WS18-6 | Previewability gate + one target root | A1–A8 | D1–D4 | — |
| WS18-7 | Agent reach: start reveals, waits, wakes; honest errors | B1–B9 | D5–D7 | WS18-6, WS18-9 |
| WS18-8 | Session lifecycle: run tokens, orphan PTYs, races | C1–C11 | D8 | WS18-7 |
| WS18-9 | Preview panel parity with the Artifact view | R1–R10, G3 | D9 | — |
| WS18-10 | CDP readback correctness + re-arm | E1–E11 | D10 | WS18-8 |
| WS18-11 | Preview performance pass | F1–F6 | — | WS18-10 |
| WS18-12 | Manual URL, detection-driven config, health | G1, G2, G4, G5 | D1 | WS18-6, WS18-8 |
| WS18-13 | Agent interaction gaps: wait_for, viewport, keys | G6 | — | WS18-7, WS18-10 |

WS18-6 and WS18-9 can run in parallel. After that the chain is serial because the cards share `PreviewSessionManager.ts` and `kleron-tools/preview.ts`.

Related, outside WS18: the macOS off-screen card `01KV8HJC1PG9APMTNVYQSY5454` (in review). WS18-9's bounds work should be re-verified on a Mac with it.

## 6. Verification approach

- Kleron's own UI can't be previewed (it is an Electron app). That makes it the **negative fixture**: with the kleron folder active, an agent should get a `native` refusal and no steer.
- **kleron-site** (Nuxt, `nuxt dev`) is the **positive fixture**: activate it in the workspace and drive the preview end to end.
- GUI checks happen in the user's dev instance from the main checkout. Agents land the change there and ask.
- Main-process tests stay electron-free (dispatcher-style seams). Previewability classification and the run-token logic should both be pure and unit-tested.

## 7. Non-goals

- No arbitrary-CDP agent tool. The [[spec-agent-driven-preview]] §11 boundaries stand.
- No multi-tab browsing inside one preview.
- No previewing native Electron/Tauri windows (screen capture of external processes). Out of scope for a dev-server preview.
- No change to the grant tiers or origin pinning.

## 8. Open questions

- **Q1.** Should the auto-reveal in D5/D6 get a sub-setting (`agents.preview.autoReveal`, tier `'ungated'`)? Proposal: no. A hidden view can't paint, so revealing is the only way the tool can work, and the activation is visible to the user.
- **Q2.** Network domain policy (F3): keep it always on for history, or enable it lazily on the first `kleron_preview_network` call and accept missing history? Decide in WS18-11 after measuring.
- **Q3.** Should `unknown` projects with a script be startable once the user approves the start prompt, instead of requiring a saved config? Proposal: no. The approval prompt doesn't tell the user what will be spawned, and the saved-config route is one click.
- **Q4.** Raise the session cap above 1, behind a real setting? Deferred until the lifecycle fixes land.
