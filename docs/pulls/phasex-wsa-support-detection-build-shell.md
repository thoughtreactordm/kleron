# Phase X WS-A — Supported-project detection + BUILD view shell

**Branch:** `phasex/wsa-support-detection-build-shell` → `main`
**Card:** [Implement supported-project detection + BUILD view shell (tab strip, empty, unsupported, canvas)](https://www.notion.so/33c735a359b2816c98e5d9169313a3e7)
**Phase:** Phase X — Builder Mode (WS-A — Preview Session Layer, X.0 Foundation)

## Summary

Lands the second WS-A foundation card: the pure `detectSupport(projectRoot)` capability descriptor and the BUILD view shell that consumes it. The renderer now has a third top tab (BUILD, sitting between CHAT and CODE) that classifies the active project — Vue/Vite is `full`, React/Astro on Vite are `beta`, anything else with a runnable dev script is `preview-only` — and dispatches between the empty / unsupported / canvas states accordingly. Run is never blocked by mode (resolved OQ#2); mode controls which Builder Mode features light up once the preview is mounted.

## Commits

1. **feat(builder): add capability-based detectSupport + builder:preview IPC** — Pure detection function over a worktree root, wired into `PreviewSessionManager.detectSupport` (replacing the `notImplemented` stub) and exposed through the new `builder:preview:detectSupport` IPC channel + preload bridge.
2. **feat(builder): scaffold BUILD view shell as third top tab** — `Build.vue` route registered as `/build` between `/chat` and `/code`; BUILD nav item added between CHAT and CODE in `TopMenu`. Composes the five WS-A shell components against the cached `ProjectSupport` from the new `previewSessions` store.

## Files Changed

- `.gitignore` — Add an exception for `src/renderer/src/components/build/` so the project-wide `build` ignore rule doesn't swallow the new BUILD shell directory.
- `src/main/builder/previewSupportDetection.ts` — New: pure `detectSupport(projectRoot)` function. Reads `package.json` and scans `vite.config.{ts,js,mts,mjs,cts,cjs}`. Returns `mode: 'full'` only for Vue/Vite (`vue` or `@vitejs/plugin-vue` dep with Vite present); `mode: 'beta'` for React/Vite and Astro; `mode: 'preview-only'` with an explicit `reason` and disabled-capabilities list for everything else (Svelte+Vite, generic Vite, Next, Nuxt, generic Node-served, missing-package.json+index.html). Centralizes capability presets so the renderer doesn't need to know the rules. Detects Tailwind via config file presence or dependency declaration for downstream WS-G/WS-H consumption.
- `src/main/builder/PreviewSessionManager.ts` — Replace the `notImplemented` stub at `detectSupport` with a delegation to the new pure function. No other changes.
- `src/main/ipc/builderPreviewIpc.ts` — New: `registerBuilderPreviewHandlers()` registering `builder:preview:detectSupport` against the `PreviewSessionManager` singleton. WS-A reserves the `builder:preview:*` namespace; only this channel is wired in this card.
- `src/main/index.ts` — Import + call `registerBuilderPreviewHandlers()` alongside the other IPC registration calls in the bootstrap path.
- `src/preload/index.ts` — New `builderPreviewDetectSupport(projectRoot)` method on the contextBridge-exposed `api` object. Calls through to `builder:preview:detectSupport`.
- `src/preload/index.d.ts` — Type declaration for `builderPreviewDetectSupport` returning `Promise<ProjectSupport>` from the shared types.
- `src/renderer/src/router.ts` — Add `/build` route between `/chat` and `/code`. Add `/build` to `PROJECT_ROUTES` so the project-required redirect treats it the same as the other workspace routes.
- `src/renderer/src/components/TopMenu.vue` — Add the BUILD `NavigationMenuItem` between CHAT and CODE with `i-lucide-blocks` icon.
- `src/renderer/src/views/Build.vue` — New view that composes the BUILD shell. Cached `ProjectSupport` drives the body: `BuildUnsupportedState` for `preview-only`, `BuildEmptyState` when there's no active session, and a placeholder canvas hint otherwise. Beta mode renders a dismissible warning banner above the canvas. Triggers `previewStore.detectSupport()` on mount and whenever the active project path changes.
- `src/renderer/src/components/build/BuildTabStrip.vue` — New: header strip per WS-A subset model (resolved OQ#3). Until session bookkeeping populates from the mount card, collapses to a header showing "BUILD", the active project name, and a mode badge (`Full` / `Beta` / `Preview only`).
- `src/renderer/src/components/build/BuildEmptyState.vue` — New: shown when the project has Builder Mode support but no preview session yet. Surfaces the auto-detected dev command if present.
- `src/renderer/src/components/build/BuildUnsupportedState.vue` — New: shown when `mode === 'preview-only'`. Per WS-A §6.4 / charter "no silent failure" principle, surfaces the human-readable `reason`, the framework + bundler + devCommand, the explicit list of available vs. disabled capabilities, and what would unlock the disabled ones (Vite + supported framework adapter). Component name preserved per the card AC; semantically this is the post-OQ#2 "preview-only" state.
- `src/renderer/src/components/build/BuildCanvasRegion.vue` — New: positioned host div for the future `WebContentsView` mount. Exposes its element ref via `defineExpose` so the next mount card can wire `setBounds` against it.
- `src/renderer/src/components/build/BuildRunButton.vue` — New: Run / Stop / Restart control. Stub today — clicking surfaces a toast pointing at the next WS-A card (mount + CDP) which will hook the button up to `PreviewSessionManager.start()`. Disabled state respects "Run is never blocked by mode" (resolved OQ#2): only disabled when there's no `devCommand` to spawn.
- `src/renderer/src/stores/previewSessions.ts` — New: thin Pinia store mirroring manager state into the renderer. Caches the per-project `ProjectSupport` from the IPC call, exposes `isDetecting` for the Run button's loading state, and pre-allocates a `sessions: PreviewSession[]` array that the mount card will populate via the future `builder:preview:event` push channel. Explicitly **not** `useBuilderStore` (that's WS-C / `SelectedElement`).

## Open question flagged for review

The card AC names the unsupported component `BuildUnsupportedState`. Post-OQ#2 reframe (resolved 2026-04-09 in the WS-A spec) the "unsupported" mode no longer exists — it became `preview-only`, where Run is still permitted but Builder Mode features are disabled. The component name is preserved verbatim for AC alignment, but semantically it renders the preview-only state with a clear list of disabled capabilities. The card notes also flag this OQ — reviewer's call on whether to rename in a follow-up.

## What's not included (deferred to other Phase X cards)

- **`builder:preview:create / start / stop / restart / sleep / wake / sendCommand / setBounds / setVisible` IPC channels** — these land with the Mount + CDP and Sleep/Wake cards. Only `detectSupport` is wired here.
- **`WebContentsView` mount + CDP attach** — the canvas region is just a positioned host div today; the mount card replaces the placeholder with a real `WebContentsView` mount target.
- **Manual URL entry fallback** — when `devCommand` is `null`, the Run button is disabled. The mount card adds the manual URL entry path per `builder.allowManualUrlEntry`.
- **`previewSessions` event subscription** — the store's `sessions` array stays empty until the mount card pushes `builder:preview:event` updates from main.
- **Per-project `builder.devCommand` override setting** — lands when the settings consumer needs it (mount card).

## Validation

- ✅ `npm run typecheck` (node + web): clean
- ✅ `npm run build`: clean — main, preload, renderer all build; `Build-2idiQdNT.js` chunk emitted
- ✅ Lint: 0 new errors in any new or modified file (831 pre-existing CRLF warnings across the repo are untouched and pre-date this branch)
- ⚠️ No unit tests — the project does not currently have a test harness. `previewSupportDetection.ts` is intentionally pure-functional and would unit-test cleanly in a follow-up.

## Test Plan

- [ ] **Vue/Vite project → full mode**: Open a Vue/Vite worktree (e.g. AllUrBase itself, or any Vite + Vue 3 project). Click the BUILD top tab. Confirm the tab strip shows a green `Full` badge, the body renders the empty state with the auto-detected dev command, and the Run button is enabled (primary color).
- [ ] **React/Vite project → beta mode**: Open a Vite + React worktree. Click BUILD. Confirm the tab strip shows a yellow `Beta` badge, a dismissible "Beta framework support" banner appears above the canvas naming "React", and the Run button is enabled (neutral color).
- [ ] **Plain Node project → preview-only mode**: Open a worktree with `package.json` + a `start` script but no Vite (e.g. an Express server). Click BUILD. Confirm the tab strip shows a "Preview only" badge, the body renders `BuildUnsupportedState` with the reason text, framework/bundler/devCommand block, and the capability list (picker / live edit struck through, insights / Playwright / detached devtools enabled). Run button still enabled.
- [ ] **Project with no `package.json`**: Open a worktree containing only an `index.html`. Confirm `BuildUnsupportedState` shows `framework: static-html`, `bundler: none`, and the `devCommand` row is hidden (Run button disabled).
- [ ] **Project with neither `package.json` nor `index.html`**: Open an empty worktree. Confirm `BuildUnsupportedState` shows `framework: unknown` and the reason explains there is no detection target.
- [ ] **Top tab order**: Confirm the top NavigationMenu reads `SPEC | CHAT | BUILD | CODE | REVIEW` left-to-right.
- [ ] **Route guard**: Navigate directly to `/build` with no project open. Confirm the renderer redirects to `/welcome` per the existing `PROJECT_ROUTES` guard.
- [ ] **Detection re-runs on project switch**: With BUILD open, switch the active project from a Vue/Vite worktree to a React/Vite worktree. Confirm the badge flips from `Full` to `Beta` and the banner appears without needing a manual reload.
- [ ] **No silent failure**: For each non-`full` project type above, confirm the user is told _why_ Builder Mode features are unavailable (the `reason` string) and _what_ would unlock them (the capability list / Vite + supported framework hint).
- [ ] **Run button stub**: Click Run on a Vue/Vite project. Confirm a toast appears explaining the lifecycle wiring lands with the next WS-A card.
- [ ] **IPC round-trip**: From the renderer DevTools console, run `await window.api.builderPreviewDetectSupport('C:/path/to/some/project')`. Confirm the returned object matches the `ProjectSupport` shape with all fields populated.
