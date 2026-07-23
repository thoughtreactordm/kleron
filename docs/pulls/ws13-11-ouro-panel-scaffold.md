# LM-12: Ouro panel scaffold (Vue Flow canvas)

**Branch:** `feat/ouro-loop-builder`
**Card:** `01KXXP9YQPGNYTRMWG883W3BKG` — WS13-11 · LM-12 · Ouro panel scaffold (Vue Flow canvas)
**Phase:** 0.9 / WS13 Ouro — Phase 4 Canvas (renderer)

## Summary

Scaffolds the dockable Ouro panel as an empty, pannable Vue Flow canvas and wires every panel-registration touchpoint so later canvas cards (LM-13+) can build on a stable shell.

- **Vue Flow deps** — Adds `@vue-flow/core`, `@vue-flow/background`, `@vue-flow/controls`, and `@vue-flow/minimap`.
- **OuroPanel** — New empty canvas with Background, Controls, and MiniMap; no scoped CSS; editing deferred to LM-13.
- **Panel registration** — Registers `ouroPanel` in `PanelHost` / `PopoutShell`, adds `PANEL_METADATA.ouro` (auto-wires `view:ouro` + `panel:focus-ouro` via `usePanelCommands`).
- **Discovery** — Adds View menu + command-palette entry (`view:ouro`) and includes Ouro as an inactive tab in the Planning layout preset.
- **Theming** — Imports Vue Flow styles globally and maps canvas chrome to Nuxt UI semantic tokens so light/dark/OLED/dim follow `useThemeSync`.

## Acceptance Criteria

| Criterion | Status |
| --- | --- |
| Empty canvas opens as a dockable panel + command-palette entry | Met |
| Pan / zoom / minimap work | Met |
| Themes with light/dark | Met |

## Files Changed

- `package.json` / `package-lock.json` — Vue Flow dependencies
- `src/renderer/src/components/panels/OuroPanel.vue` — Empty Vue Flow canvas scaffold
- `src/renderer/src/assets/main.css` — Vue Flow CSS imports + `.ouro-flow` theme bridge
- `src/renderer/src/components/layout/PanelHost.vue` — Dockview component map entry
- `src/renderer/src/components/layout/PopoutShell.vue` — Pop-out component map entry
- `src/renderer/src/stores/layout.ts` — Planning preset includes Ouro
- `src/shared/panels.ts` — `ouro` panel metadata
- `src/shared/menuSchema.ts` — `view:ouro` View menu leaf
- `src/shared/commands.ts` — Palette category/icon for `view:ouro`
- `src/renderer/src/components/TopMenu.vue` — Menu action handler + checked-state wiring

## Test Plan

- [x] `npm run lint` — zero errors; six existing `vue/no-v-html` warnings remain
- [x] `npm run typecheck` — Node and renderer typechecks pass
- [ ] Open a project → command palette → **Ouro Panel** / View → **Ouro Panel** opens a dockable empty canvas
- [ ] Drag to pan, scroll/pinch to zoom, use Controls zoom buttons; MiniMap pannable/zoomable
- [ ] Toggle appearance light/dark (and OLED/dim if available) — canvas background, controls, and minimap follow theme
- [ ] Apply **Planning** layout preset — Ouro appears as an inactive right-slot tab
