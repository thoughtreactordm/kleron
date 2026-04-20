# /audit-theme

Audit theme token consistency across the three rendering targets: Nuxt UI (Tailwind), Monaco Editor, and xterm Terminal.

## When to Use

- After modifying `useThemeSync.ts`, `monaco.ts`, or `ansiPalettes.ts`
- After adding a new appearance setting
- After changing how colors propagate between systems
- When investigating visual inconsistencies between editor, terminal, and UI chrome

## Steps

1. **Map the theme propagation chain** — Read these files and trace the flow:
   - `src/renderer/src/composables/useThemeSync.ts` — the central orchestrator
   - `src/renderer/src/monaco.ts` — Monaco theme definitions and `buildMatchUIColors()`
   - `src/shared/settings/ansiPalettes.ts` — xterm ANSI palette definitions
   - `src/renderer/src/utils/cssColor.ts` — Tailwind palette hex lookup (`twHex`, `twHexAlpha`, `twRgba`)
   - `src/renderer/src/assets/main.css` — CSS custom properties and OLED overrides

2. **Inventory all color tokens per system**:

   **Nuxt UI / Tailwind** — Extract from `useThemeSync.ts`:
   - Which `appConfig.ui.colors` keys are set (primary, secondary, neutral)
   - Which CSS custom properties are written directly (`--ui-radius`, zoom)
   - What HTML class toggles exist (`oled`)

   **Monaco** — Extract from `monaco.ts`:
   - Every key in the `buildMatchUIColors()` return object (e.g. `editor.background`, `editorCursor.foreground`)
   - Which Tailwind palette + shade each key maps to (e.g. `neutral-900`, `primary-400`)
   - Whether alpha/opacity variants are used (`twHexAlpha`)

   **xterm** — Extract from `useThemeSync.ts` and `ansiPalettes.ts`:
   - Every key in the `buildXtermTheme()` return object (`background`, `foreground`, `cursor`, `selectionBackground`)
   - Which Tailwind palette + shade each key maps to
   - The 16 ANSI colors per palette variant

3. **Cross-reference token coverage** — Build a matrix of semantic color roles:

   | Semantic Role | Nuxt UI Source           | Monaco Key                   | xterm Key             | Consistent?         |
   | ------------- | ------------------------ | ---------------------------- | --------------------- | ------------------- |
   | Background    | neutral-950 / oled black | `editor.background`          | `background`          | Check shades match  |
   | Foreground    | neutral-100              | `editor.foreground`          | `foreground`          | Check shades match  |
   | Cursor        | primary-400              | `editorCursor.foreground`    | `cursor`              | Check color + shade |
   | Selection     | primary with alpha       | `editor.selectionBackground` | `selectionBackground` | Check alpha values  |
   | Scrollbar     | neutral shades           | `scrollbarSlider.*`          | (CSS)                 | Check match         |

   Flag any semantic role where:
   - The same shade is used in one system but a different shade in another (e.g. neutral-800 vs neutral-900)
   - A color role exists in one system but not another
   - Alpha/opacity values differ between systems for the same role
   - OLED mode is handled in some systems but not others

4. **Check OLED mode handling** — Verify that when `appearance.oledMode` is true:
   - Nuxt UI: HTML class `oled` is toggled, CSS overrides neutral-900/950 to pure black
   - Monaco: `buildMatchUIColors` receives `oled=true` and uses `#000000` for backgrounds
   - xterm: `buildXtermTheme` receives `oled=true` and uses `#000000` for background
   - Titlebar: `setTitleBarOverlay` receives black color

5. **Verify color derivation consistency** — For each `twHex()` / `twHexAlpha()` / `twRgba()` call:
   - The palette name comes from the same setting (e.g. both Monaco and xterm read from `appearance.neutralColor`)
   - The shade number is appropriate for the context (backgrounds use 900/950, text uses 100/200)
   - The canvas-based sRGB conversion in `cssColor.ts` is invoked consistently

6. **Report** — Present a summary:

   ```
   Theme Audit Results
   ═══════════════════

   Tokens audited: 23
   Consistent: 21
   Gaps: 2

   ISSUE: Monaco `editor.lineHighlightBackground` uses neutral-800
          but xterm has no equivalent line-highlight token
          → Acceptable (terminal doesn't have line highlighting)

   ISSUE: OLED override missing for `editorWidget.background` in Monaco
          → Uses neutral-850 instead of pure black when oled=true
          → Suggest fix in buildMatchUIColors()
   ```

7. **Offer to fix** — For each actionable issue, propose a specific code change with file path and line number.

## Notes

- The canonical color resolution path is: Tailwind palette name → `twHex(name, shade)` → canvas fillStyle → getImageData → hex string. This avoids CSS variable resolution timing issues.
- Not all tokens need to match 1:1 between systems — some are system-specific (e.g. Monaco has `minimap.background`, xterm has ANSI palette). Focus on shared semantic roles.
- Dark mode only — do not flag absence of light mode tokens. This project does not support light mode.
- When in doubt about Nuxt UI's resolved CSS variables, check `main.css` for explicit overrides.
