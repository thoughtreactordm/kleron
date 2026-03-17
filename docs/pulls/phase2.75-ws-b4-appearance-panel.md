# WS-B-4: Appearance Settings Panel

**Branch:** `phase2.75/ws-b4-appearance-panel`
**Card:** https://www.notion.so/325735a359b2812d93a2c0d192d69c83
**Phase:** Phase 2.75 — Settings Audit and Improvement

## Summary

Implements the Appearance section of the Settings view with full live-preview controls for all `appearance.*` settings, and replaces the CSS variable resolution pipeline with direct Tailwind palette lookups to fix oklch color parsing failures in Chromium.

- **Appearance Settings UI** — Adds the Appearance section to `Settings.vue`: 17-swatch primary color grid, 9-swatch neutral color grid, Match UI toggle (Monaco palette sync), Terminal ANSI Palette select (Default, Solarized, One Dark, Dracula), UI Scale select (0.8–1.2), and UI Radius slider (0–1 rem). All controls read/write `useSettingsStore` and apply immediately via `useThemeSync`.
- **Direct palette color resolution** — Replaced the CSS variable → `getComputedStyle` → rgb-regex pipeline with direct lookups from `tailwindcss/colors`, converting oklch to sRGB hex via a 1×1 canvas (`cssColor.ts`). Fixes Tailwind v4's oklch color format breaking the old regex and eliminates a style-tag timing race introduced by `@unhead/vue`'s deferred writes.
- **Monaco theme authority centralized** — Removed the competing Monaco theme watcher from `App.vue`; `useThemeSync` is now the sole authority. Electron titlebar `symbolColor` is also synced alongside background.
- **Secondary color setting** — Added `appearance.secondaryColor` to the settings schema and wired it through the theme sync pipeline.
- **Titlebar IPC** — Extended main/preload IPC to accept and apply titlebar color updates from the renderer.

## Files Changed

- `src/renderer/src/views/Settings.vue` — Added full Appearance section; refined control layout and swatch rendering
- `src/renderer/src/utils/cssColor.ts` — New utility: direct Tailwind palette lookup + oklch→hex canvas conversion
- `src/renderer/src/composables/useThemeSync.ts` — Replaced CSS var pipeline with `cssColor` lookups; centralized Monaco theming; added secondaryColor and titlebar sync
- `src/renderer/src/monaco.ts` — Replaced CSS var resolution with direct palette lookup; trimmed competing theme logic
- `src/renderer/src/App.vue` — Removed competing Monaco theme watcher; `useThemeSync` now owns it
- `src/shared/settings/schema.ts` — Added `appearance.secondaryColor` field
- `src/renderer/src/components/TerminalTab.vue` — Updated to use new color resolution path
- `src/renderer/src/components/code/CodeTab.vue` — Updated to use new color resolution path
- `src/renderer/src/components/review/ReviewTab.vue` — Updated to use new color resolution path
- `src/main/index.ts` — Added IPC handler for titlebar color updates
- `src/preload/index.ts` — Exposed titlebar color IPC to renderer
- `src/preload/index.d.ts` — Type declarations for new IPC surface
- `docs/pulls/phase2.75-ws-b4-appearance-panel.md` — This document

## Test Plan

- [ ] Click each primary color swatch — UI theme updates immediately; active swatch shows check mark
- [ ] Click each neutral color swatch — backgrounds, borders, and text update immediately; active swatch shows check mark
- [ ] Toggle Match UI — Monaco editor palette matches the active primary color; toggling off reverts to Editor theme
- [ ] Change ANSI Palette — terminal colors update in open terminals
- [ ] Change UI Scale — entire interface zooms to selected percentage
- [ ] Move UI Radius slider — border radius changes across app
- [ ] Restart app — all appearance settings persist across restarts
