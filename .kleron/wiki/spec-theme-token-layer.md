---
title: 'Spec: Theme Token Layer'
created: '2026-09-27T22:27:57.007Z'
updated: '2026-11-10T23:30:00.000Z'
---
# Spec: Theme Token Layer

Branch: `expriment/kleron-themes-v2`. Ported from Oscine's token layer (`oscine/.kleron/wiki/fermata-theme-token-layer.md`) and adapted to Kleron. Status: steps 1–4 landed; the raw-colour sweep and its audit landed on `fix/theme-raw-colour-sweep`.

## Shape

- **`src/shared/theme/`** is pure code, covered by vitest, and shared by main and renderer. It holds the token catalog (`tokens.ts`, `--kleron-*`), OKLCH ramps (`ramp.ts`: seed / Tailwind palette / 11 custom steps), generated Tailwind palettes (`palettes.ts`, `npm run palettes`), WCAG 2.1 AA pairs (`contrast.ts`), built-in themes and dark surfaces (`themes.ts`), the resolver (`resolve.ts`), override validation (`overrides.ts`), hex accessors for JS consumers (`hex.ts`), and `selectTheme` / `windowChrome` (`select.ts`).
- **`src/renderer/src/theme/bridge.css`** is static and assigns Nuxt UI's `--ui-*` and Tailwind's `--radius-*`, `--text-*` and `--font-*` from the tokens. `applyTheme.ts` writes the resolved tokens inline on `<html>` and caches them for the `index.html` pre-paint replay.
- **`useThemeSync`** resolves one theme from `appearance.colorMode`, `theme.name`, `theme.darkSurface`, `theme.overrides` and OS reduced-motion. It pushes that theme to the document, CodeMirror chrome, Shiki, xterm and the titlebar overlay.
- **Main process:** `window/windowTheme.ts` sets `BrowserWindow.backgroundColor` and `titleBarOverlay` from the same resolver, and keeps them synced on settings or `nativeTheme` changes. Preview `WebContentsView`s take their background from the same `currentWindowChrome()`.
- **UI:** `ThemePicker` (Appearance and onboarding) and `ThemeEditorControl` → `ThemeTokenEditor` modal. Palette commands: `Theme: <name>` and the dark-surface choices.
- **Panel spacing ([[spec-spaced-panels]]):** two tokens drive the spaced layout. `surface.canvas` (`--kleron-surface-canvas`, Tailwind `bg-canvas` via `--ui-bg-canvas`) is the surface behind the panels: the tab strips in both modes and the gaps between cards. `shape.panelGap` (`--kleron-shape-panel-gap`, a `length` token) is the gap; `spacing.ts` parses it once for both processes (`panelGapPx`, clamped to 0–24px), and spaced mode is `panelGapPx > 0`. `applyTheme` writes the parsed gap as `--kleron-panel-gap-px` and sets `data-panel-spacing` on `<html>`. The Appearance tab's experimental **Panel Spacing** select and the `Panel Spacing: Flush / Snug / Comfortable` palette commands write `theme.overrides['shape.panelGap']` (`0px` / `4px` / `8px`, `PANEL_SPACINGS`); any other gap is set in the token editor, and the select then shows it as Custom.
- **Guard:** `npm run audit:colours` (`scripts/audit-colours.mjs`, chained into `npm run lint`) flags raw colours in renderer `.vue`/`.ts`/`.css`, including `<style>` blocks.

## Decisions

| # | Decision | Why / rejected alternative |
|---|---|---|
| K1 | Kleron tokens drive Nuxt UI, not the other way round | An alias layer limits every theme to a Tailwind palette. The Nocturne built-in is off-palette to prove the layer is real. |
| K2 | Public token subset only; ids are a stability promise | Renaming a token orphans user overrides. Unknown overrides are **kept**, not dropped. |
| K3 | WCAG 2.1 AA, **warn, never block** | Blocking would make a deliberately low-contrast theme unauthorable. `STRICT_CONTRAST_PAIRS` records the two pairs the defaults skip. High Contrast is measured against them. |
| K4 | The bridge's variable block is unlayered; element font rules live in `@layer base` | Nuxt UI's `--ui-*` defaults sit in `@layer theme`, so an unlayered block wins. Unlayered `h1`/`body` rules would beat every Tailwind utility class, so those go in `@layer base`. |
| K5 | Dim / OLED are a `theme.darkSurface` layer: over the shared mapping, under theme values and overrides | They replace the `.dark.dim` / `.dark.oled` CSS blocks and are now contrast-checked. OLED blacks only the window; raised surfaces keep their depth. |
| K6 | Editor and terminal **chrome** come from tokens. Syntax palettes (Ember/Kiln/Frost/Signal) and ANSI presets stay separate pickers | User's choice. Full syntax tokens would be a much larger public API. |
| K7 | `appearance.colorMode` kept as-is. New keys: `theme.name`, `theme.darkSurface`, `theme.overrides` | colorMode is read by App.vue, the menus, commands, widgets and the agent settings tool. Renaming it would be churn without a gain. |
| K8 | Eight old `appearance.*` colour, font and shape keys migrate into overrides on first read. **The old keys stay on disk** (`PRESERVED_LEGACY_KEYS`) | `settings.json` is shared across builds, so main-branch builds keep their look. Drop the exemption once no supported build predates the layer. |
| K9 | Font roles: heading / body / mono. Editor and terminal fonts stay independent | A code font is a per-tool ergonomic choice, not a theme's. |
| K10 | No border-width token | Tailwind's `.border` is a literal `1px`, so a token would do nothing. |
| K11 | Shareable theme files: **later** | The public/private token split already makes a `.klerontheme` format cheap to add. |
| K12 | Agents and widgets get `theme.name` / `theme.darkSurface` in place of `primaryColor` / `secondaryColor` | The old keys no longer exist. |
| K13 | Status colours (error / warning / success / info) use Nuxt UI semantic classes; categorical colours stay fixed and opt out with a `raw-colour-ok: <reason>` comment | Raw `red-*`/`amber-*` utilities are Tailwind's static palette and ignore the theme. `neutral-*` and the role ramps are themed and allowed. Fixed on purpose: kanban priority ramp and `in-review` violet (`utils/kanbanMeta.ts`), the a11y Insights chip, Pokémon types, widget badge colours, QR ink, video letterbox, the SVG "paper" surface, the break scrim, shadows. |
| K14 | The guard is an audit script, not an ESLint rule | ESLint can't see `<style>` blocks or `.css` files, where half the raw colours lived. It follows the `audit:typography` precedent. |
| K15 | `surface.canvas` is its own colour token, not a mix of `surface.base` | The native window chrome needs a literal hex. Light canvas is neutral-100, dark neutral-950. Dim and OLED both take it to black; OLED matches the black window so a flush strip doesn't read as a grey band. |
| K16 | `shape.panelGap` defaults to `0px` (flush) in `STRUCTURAL_DEFAULTS`, and spaced mode is derived from it, with no settings key or experience-mode tier | One value, no state that can disagree with it. It lives in `theme.overrides`, so the Panel Spacing control shows in every mode (spaced-panels S1, S2, S20). |

## Visible changes vs. before

- Light-mode accents use step 700, not 500–600, to reach ≥ 4.4:1 on white and on raised panels.
- Editor light background is `surface.base` (white), no longer neutral-50, so it matches the terminal. Editor foreground is `text.base`.
- Warning status is Kleron's `yellow` ramp everywhere, including editor diagnostics (previously amber).
- The OLED window background is true black everywhere. It was `oklch(0.1 0 0)` in CSS but `#000` in the editor and terminal.
- Status UI (Insights, timers, permission prompt, chat sidebar, diff counts, kanban statuses) follows the theme's semantic colours. Kanban `low` priority is green everywhere (the editor had drifted to sky).

## Remaining

1. Contrast check for the syntax palette and ANSI presets against the resolved editor/terminal background, surfaced in the Appearance tab.
2. `.klerontheme` export/import (K11).
3. The colour audit covers the renderer only; `src/main` has no raw-colour guard.
