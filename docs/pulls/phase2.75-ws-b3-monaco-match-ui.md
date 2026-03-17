# WS-B-3: Monaco Match UI Mode

**Branch:** `phase2.75/ws-b3-monaco-match-ui`
**Card:** https://www.notion.so/325735a359b2815db291ce06f251b472
**Phase:** Phase 2.75 — Settings Audit and Improvement

## Summary

Implements the Monaco "Match UI" mode that auto-derives editor chrome colors from the active Nuxt UI palette and wires the toggle into `useThemeSync` so the editor updates in real-time when appearance settings change.

- **`applyMatchUITheme` (monaco.ts)** — new exported function that reads resolved Nuxt UI CSS variables (`--ui-color-neutral-{900,100,500,800}`, `--ui-color-primary-{400,800}`) via throwaway DOM elements (letting Chromium handle the full oklch → RGB conversion), converts to 6- and 8-char hex, and registers a `vs-dark`-based `IStandaloneThemeData` as `'match-ui'` via `monaco.editor.defineTheme`. Uses `inherit: true` and empty `rules: []` so syntax token highlighting falls through to vs-dark defaults — only editor chrome colors (background, foreground, cursor, selection, line numbers, widget backgrounds, line highlight) are overridden. Calling `defineTheme` with the same name again updates the theme in-place, enabling real-time color changes.
- **`syncMonacoTheme` wiring (useThemeSync.ts)** — replaces the WS-B-1 no-op stub with a real async implementation that branches on `appearance.editorMatchUI`: true calls `applyMatchUITheme()`; false awaits `applyMonacoTheme(editor.theme)` to restore the user's selected community/built-in theme. Called from the existing `primaryColor` and `neutralColor` watchers (after `nextTick`, so CSS vars are already updated) and from a new dedicated `editorMatchUI` watcher that handles the toggle.

## Files Changed

- `src/renderer/src/monaco.ts` — added CSS var resolution helpers (`resolveVarRgb`, `rgbToHex6`, `varHex`, `varHexAlpha`) and the exported `applyMatchUITheme()` function
- `src/renderer/src/composables/useThemeSync.ts` — imported `applyMatchUITheme` and `applyMonacoTheme`; replaced stub `syncMonacoTheme` with async implementation; added `editorMatchUI` watcher; updated all call sites to `await syncMonacoTheme()`

## Test Plan

- [ ] Enable `appearance.editorMatchUI: true` in `settings.json` and open a Monaco editor — verify background matches neutral-900, foreground matches neutral-100, cursor matches primary-400
- [ ] With Match UI on, change `appearance.primaryColor` — verify Monaco cursor color updates in real-time without reload
- [ ] With Match UI on, change `appearance.neutralColor` — verify Monaco background/foreground/line numbers update in real-time
- [ ] Toggle `appearance.editorMatchUI` off — verify Monaco reverts to the theme specified by `editor.theme`
- [ ] Toggle `appearance.editorMatchUI` on — verify Monaco switches back to the derived Match UI theme
- [ ] Verify syntax highlighting (keywords, strings, comments) remains readable with Match UI on — colors should come from vs-dark base, not the palette
- [ ] Toggle `appearance.editorMatchUI` with no editor tabs open — verify no errors thrown; opening an editor tab afterward applies the correct theme
