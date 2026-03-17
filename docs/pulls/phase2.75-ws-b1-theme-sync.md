# WS-B-1: Theme Sync Composable + Titlebar

**Branch:** `phase2.75/ws-b1-theme-sync`
**Card:** https://www.notion.so/325735a359b281a9a64ff18ca68eb51d
**Phase:** Phase 2.75 — Settings Audit and Improvement

## Summary

Creates the central theme orchestrator (`useThemeSync`) that bridges appearance settings to Nuxt UI's runtime CSS variable system and the Electron titlebar.

- **`useThemeSync` composable** — watches `appearance.primaryColor` and `appearance.neutralColor` from the Pinia settings store and assigns them to `useAppConfig().ui.colors.*`, triggering Nuxt UI's Tier 2 CSS variable regeneration chain (all component colors update instantly). Both watches use `{ immediate: true }` so the theme is applied on first mount, not only on change.
- **`--ui-radius` and zoom** — watches `appearance.uiRadius` and writes it directly as `--ui-radius` on `document.documentElement`; watches `appearance.uiScale` and applies it via CSS `zoom` on `<html>`, scaling the entire renderer viewport.
- **Electron titlebar sync** — after the neutral color changes and Nuxt UI regenerates its CSS vars, resolves `--ui-color-neutral-900` to a hex value by mounting a throwaway DOM element (Chromium resolves the full oklch → RGB chain) and sends it to a new `window:setTitleBarOverlay` IPC channel. The main-process handler calls `win.setTitleBarOverlay({ color })`, kept no-op on macOS.
- **WS-B-2/B-3 stub hooks** — `syncXtermTheme` and `syncMonacoTheme` are exported stubs called from both color watchers, ready to be fleshed out in subsequent workstreams.
- **App.vue initialization** — `useThemeSync()` is called once in `onMounted` after settings hydration, establishing all watchers for the lifetime of the app.

## Files Changed

- `src/renderer/src/composables/useThemeSync.ts` — new composable: four `watch` calls (primary, neutral, radius, scale), CSS var resolver, hex converter, IPC titlebar call, and exported stubs
- `src/renderer/src/App.vue` — imports and calls `useThemeSync()` after `initSettingsListener()`
- `src/preload/index.ts` — adds `setTitleBarOverlay(color)` invoking `window:setTitleBarOverlay` IPC channel
- `src/preload/index.d.ts` — adds `setTitleBarOverlay: (color: string) => Promise<void>` to the `window.api` type
- `src/main/index.ts` — adds `ipcMain.handle('window:setTitleBarOverlay', ...)` calling `mainWindow.setTitleBarOverlay({ color })`, platform-guarded for Windows/Linux

## Test Plan

- [ ] Open Settings, change `appearance.primaryColor` to any value (e.g. `blue`) — confirm all Nuxt UI component colors (buttons, active tabs, links) update immediately without a reload
- [ ] Change `appearance.neutralColor` (e.g. from `stone` to `zinc`) — confirm backgrounds, borders, and text colors across the app update immediately
- [ ] Change `appearance.neutralColor` on Windows — confirm the Electron titlebar background color updates to match the new neutral-900 shade
- [ ] Change `appearance.uiRadius` — confirm border radius changes are visible across buttons, cards, and inputs
- [ ] Change `appearance.uiScale` — confirm the entire UI zooms in or out uniformly
- [ ] Relaunch the app with non-default appearance settings saved — confirm the theme (colors, radius, scale) is applied on startup before any user interaction
- [ ] Confirm `syncMonacoTheme` and `syncXtermTheme` stub functions exist and are exported from `useThemeSync.ts` (inspectable in source; no runtime behavior expected until WS-B-2/B-3)
