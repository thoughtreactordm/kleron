# WS-B-4: Appearance Settings Panel

**Branch:** `phase2.75/ws-b4-appearance-panel`
**Card:** https://www.notion.so/325735a359b2812d93a2c0d192d69c83
**Phase:** Phase 2.75 — Settings Audit and Improvement

## Summary

Implements the Appearance section of the Settings view: UI for all `appearance.*` settings with color swatches, toggles, selects, and sliders. Changes apply immediately via `useThemeSync` (no save button).

## Deliverables

1. **Primary Color selector** — Grid of 17 clickable swatches (red through rose). Active swatch shows a check mark.
2. **Neutral Color selector** — Grid of 9 clickable swatches (slate through olive). Same pattern.
3. **Match UI toggle** — USwitch for `appearance.editorMatchUI` with description.
4. **Terminal ANSI Palette dropdown** — USelect for Default, Solarized, One Dark, Dracula.
5. **UI Scale select** — Stepped options: 80%, 90%, 100%, 110%, 120%.
6. **UI Radius slider** — USlider 0–1 rem in 0.125 steps with tooltip.

## Files Changed

- `src/renderer/src/views/Settings.vue` — Added Appearance section; replaced placeholder with full controls

## Test Plan

- [ ] Click primary color swatch — UI theme updates immediately
- [ ] Click neutral color swatch — backgrounds, borders, text update immediately
- [ ] Toggle Match UI — Monaco editor palette matches or reverts to Editor theme
- [ ] Change ANSI palette — terminal colors update in open terminals
- [ ] Change UI Scale — entire interface zooms
- [ ] Move UI Radius slider — border radius changes across app
- [ ] Restart app — all appearance settings persist
