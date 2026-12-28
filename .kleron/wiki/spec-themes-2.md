---
title: 'Spec: Themes 2.0 & UI Polish Layers'
created: '2026-12-17T22:12:00.000Z'
updated: '2026-12-17T22:12:00.000Z'
---
**Status:** Cut to Board · **WS67** (`ws67/integration`) · **0.30.0 Public Beta (Flagship)** · 2026-12-17 · Related to [[early-0-30-0-tweaks-and-polish]], [[spec-theme-token-layer]], [[spec-0-30-0-qol-and-fixes]], [[spec-experience-modes]] · Incorporates `ws41/polish-layer` (`spec-ui-effects`)

---

## 1. Why

Kleron already has a rich semantic token engine (`src/shared/theme/tokens.ts`, `resolve.ts`, `useThemeSync.ts`) and an experimental three-layer UI polish branch (`ws41/polish-layer`), but the user-facing theming experience still feels unfinished for a public beta:

1. **Modal wall of 69 tokens.** `ThemeEditorControl.vue` opens `ThemeTokenEditor.vue` in a modal that blocks the very workspace you are trying to style and scrolls one long flat list of ~69 tokens.
2. **No real theme management.** All customizations collapse into a single anonymous `theme.overrides` map — users cannot save multiple looks, switch between custom themes, or share/import/export themes.
3. **No CSS escape hatch for power users or agents.** Token overrides cover semantic values, but users and agents who want targeted visual refinements have no sanctioned, safe custom CSS override surface.
4. **UI 2.0 polish layers are sitting on a branch.** `ws41/polish-layer` already distilled the earlier `experiment/ui-plus` explorations into three crisp, composable layers (**Depth**, **Sheen**, **Glass**), which belong directly in Themes 2.0 so Kleron ships with a refined, unmistakable visual identity.

---

## 2. Locked Design Decisions

| ID | Decision | Details |
|---|---|---|
| **TH1** | **Inline categorized Token Editor in Settings** | Move `ThemeTokenEditor` out of the modal into the Settings → Appearance / Themes surface. Organize tokens by category tabs/pills (`Color Roles`, `Accents`, `Surfaces`, `Text`, `Borders`, `Shape`, `Type`, `Motion` from `TOKEN_GROUPS`) while retaining search, the `"Yours (n)"` modified filter, Revert, and the WCAG AA contrast checker. |
| **TH2** | **Live app + compact Preview Strip** | Edits apply live to the running app immediately via `useThemeSync` (with clear unsaved/dirty indicator, Save, and Revert), paired with a compact **Theme Preview Strip** docked inside Settings showing real Kleron elements side-by-side (buttons, inputs, badges, mini chat card, CodeMirror syntax snippet, active panel border, and Polish layers) so every token change is legible at a glance. |
| **TH3** | **Portable named theme files (Save / Import / Export)** | Store user themes as portable JSON files (`*.kleron-theme.json`) in Kleron's user-data `themes/` directory. Each file bundles metadata, base theme/mode, token overrides, UI Polish flags (`depth`/`sheen`/`glass`), and optional custom CSS. Support Save, Save As, Duplicate, Rename, Delete, Import, and Export. Existing `theme.overrides` migrates cleanly without dropping user tweaks. |
| **TH4** | **Editable Custom CSS override layer + agent approval** | Add a dedicated custom CSS override layer injected via a single managed `<style>` element after base tokens and polish CSS. Editable inline in Settings OR opened in Kleron's CodeMirror editor (live-reloading on save), protected by a one-click **Enable Custom CSS** safe kill-switch (and command-palette reset). Agents can inspect active theme tokens/CSS and propose theme or CSS updates via the approval card (never silent writes). |
| **TH5** | **Integrate & refine `ws41/polish-layer` (Depth / Sheen / Glass)** | Pull in the three-layer polish architecture from `ws41/polish-layer` (`appearance.polish.depth`, `appearance.polish.sheen`, `appearance.polish.glass` → `data-fx-depth\|sheen\|glass="on\|off"` on `<html>`), refine contrast/edges/GPU perf across built-in dark & light themes, respect `prefers-reduced-motion`, and allow portable themes to carry their preferred Polish defaults. |

---

## 3. Data Shapes, Storage & IPC Contract

### 3.1 Portable Theme File Format (`TH3`)

Stored under `<userData>/themes/<id>.kleron-theme.json` (and exported/imported using the exact same schema):

```ts
export interface KleronThemeFile {
  schemaVersion: 1
  id: string
  name: string
  author?: string
  description?: string
  createdAt: string
  updatedAt: string
  /** Built-in theme base (e.g. 'kleron-default', 'nord', etc.) */
  baseTheme: string
  /** Optional preferred mode/surface when activating this theme */
  colorMode?: 'light' | 'dark' | 'system'
  darkSurface?: string
  /** Semantic token overrides (same map shape as theme.overrides) */
  tokens: Record<string, string | RampSpec>
  /** Optional UI Polish layer defaults bundled with the theme */
  polish?: {
    depth: boolean
    sheen: boolean
    glass: boolean
  }
  /** Optional custom CSS override snippet */
  customCss?: string
}
```

- **Validation on import:** Strictly validate schema version, token keys (flagging unknown keys as non-fatal orphans, matching existing `tokenRows.ts` orphan handling), and CSS payload size cap (e.g. `128 KB`). Never execute scripts; inject CSS strictly via `styleEl.textContent`.
- **Legacy migration:** If a user upgrades with non-empty `theme.overrides` and no saved custom theme selected, keep `theme.overrides` live and offer one-click **"Save current tweaks as theme"** so nothing breaks or vanishes on upgrade.

### 3.2 IPC & Main-Process Theme Store (`src/main/` ↔ `src/preload/`)

| Channel | Args | Returns | Purpose |
|---|---|---|---|
| `themes:list` | `void` | `KleronThemeFile[]` | List all user themes in `<userData>/themes/` |
| `themes:save` | `{ theme: KleronThemeFile }` | `{ ok: true, theme: KleronThemeFile }` | Save or update a portable theme file |
| `themes:delete` | `{ id: string }` | `{ ok: true }` | Delete a user theme file (falls back cleanly if active) |
| `themes:import` | `void` | `{ ok: true, theme } \| { cancelled: true }` | Open native file dialog for `.kleron-theme.json` / `.json`, validate, save |
| `themes:export` | `{ id: string }` | `{ ok: true, path: string } \| { cancelled: true }` | Save active/selected theme to user-chosen file path |
| `themes:open-css-in-editor` | `{ id?: string }` | `{ path: string }` | Materialize/sync editable CSS buffer or file for CodeMirror editing with live reload |

### 3.3 Custom CSS Layer & Agent Access (`TH4`)

- **Injection order in `useThemeSync`:**
  1. Base theme + resolved semantic tokens (`src/shared/theme/resolve.ts`)
  2. UI Polish layer (`src/renderer/src/theme/polish.css`, gated by `data-fx-depth|sheen|glass`)
  3. Custom CSS layer (`<style id="kleron-custom-theme-css">`, populated only when `theme.customCssEnabled === true`)
- **Safety:**
  - Toggle `theme.customCssEnabled` immediately clears `styleEl.textContent` without deleting the user's CSS text.
  - Palette command `Theme: Disable Custom CSS (Safe Mode)` guarantees instant recovery if bad CSS hides Settings controls.
- **Agent integration (aligns with [[spec-0-30-0-qol-and-fixes]] Q8–Q9):**
  - Agents can read the active theme summary, token overrides, polish flags, and custom CSS via `kleron_get_settings` / theme inspection.
  - Agents can propose token override updates, polish flag toggles, or custom CSS changes through an approval-gated tool call (`gateOr`), showing a clear diff/preview summary in the approval card before applying.

### 3.4 UI Polish Layers (`TH5` — from `ws41/polish-layer`)

Port and polish the existing `ws41/polish-layer` implementation:
- `src/renderer/src/theme/polish.ts` (`POLISH_KEYS`, `applyPolish`)
- `src/renderer/src/theme/polish.css` (audit every selector across dark & light modes, Dockview panels, Nuxt UI popovers/menus/dialogs, CodeMirror widgets, Hub, and TabJoinSeam)
- `src/main/window/WindowManager.ts` & `windowTheme.ts` (desktop translucency for **Glass**, graceful fallback on Linux/compositors without backdrop vibrancy, clear restart notice only when the window-backing part changes)
- Honor `prefers-reduced-motion: reduce` for hover lift/sheen transitions and ensure WCAG AA contrast remains intact with all combinations of `Depth`, `Sheen`, and `Glass` toggled on/off.

---

## 4. UI Surfaces, Settings, Palette & Shortcuts

### 4.1 Settings → Appearance / Themes Layout (`TH1`–`TH5`)

Replace the modal-launching `ThemeEditorControl.vue` with a structured Appearance / Themes workspace inside Settings:
1. **Theme Bar:** Active theme picker (Built-in + Saved user themes), **Save** / **Save As** / **Revert** (when dirty), **Import**, **Export**, **Delete** (for user themes).
2. **Compact Theme Preview Strip:** Always visible (collapsible) miniature specimen showcasing Nuxt UI buttons/inputs/badges, a mini chat turn, a 4-line Shiki/CodeMirror snippet, active/inactive borders, and live Depth/Sheen/Glass rendering.
3. **UI Polish Toggles:** Clean 3-card/toggle strip for **Depth**, **Sheen**, and **Glass** with concise descriptions and restart hint on Glass window transparency.
4. **Categorized Token Editor:** Category tabs (`Color Roles`, `Accents`, `Surfaces`, `Text`, `Borders`, `Shape`, `Type`, `Motion`) + Search + `"Yours (n)"` modified filter + WCAG AA contrast bar.
5. **Custom CSS Section:** Enable/Disable safe kill-switch toggle, inline CSS editor (or **"Edit in CodeMirror"** button for full-screen editing with live preview), and **Reset CSS**.

### 4.2 Settings (`src/shared/settings/`)

| Key | Type | Default | `tier` | `agentAccess` | Description |
|---|---|---|---|---|---|
| `theme.activeCustomId` | `string \| null` | `null` | `'ungated'` (appearance preference) | `'write-gated'` | Active saved portable theme ID, or `null` for built-in theme. |
| `theme.customCssEnabled` | `boolean` | `false` | `'ungated'` (appearance preference) | `'write-gated'` | Master kill-switch enabling the custom theme CSS override layer. |
| `theme.customCss` | `string` | `''` | `'ungated'` (sub-setting of `theme.customCssEnabled`) | `'write-gated'` | Active custom CSS override string (also synced with active portable theme). |
| `appearance.polish.depth` | `boolean` | `false` | `'ungated'` (appearance preference) | `'write-gated'` | Depth polish layer: soft surface shadows, press settle, recessed inputs. |
| `appearance.polish.sheen` | `boolean` | `false` | `'ungated'` (appearance preference) | `'write-gated'` | Sheen polish layer: hue-matched lit rims, tonal control shading, focus halo. |
| `appearance.polish.glass` | `boolean` | `false` | `'ungated'` (appearance preference) | `'write-gated'` | Glass polish layer: frosted popovers/menus/dialogs and translucent window backing. |

### 4.3 Palette & Shortcuts
- `Theme: Open Theme Editor` (jumps directly to Settings → Appearance / Themes)
- `Theme: Import Theme File` / `Theme: Export Active Theme`
- `Theme: Toggle Depth / Sheen / Glass Polish`
- `Theme: Disable Custom CSS (Safe Mode)`

---

## 5. Workstream & Card Cut

| Wave | Card | Branch | Scope |
|---|---|---|---|
| **Wave 1** | `WS67-1` | `ws67/portable-theme-store` | `KleronThemeFile` schema/validator, main-process `<userData>/themes/` store, IPC channels (`list`/`save`/`delete`/`import`/`export`), legacy `theme.overrides` migration (`TH3`). |
| **Wave 1** (parallel) | `WS67-2` | `ws67/polish-layers` | Port & refine `ws41/polish-layer` (`Depth` / `Sheen` / `Glass` — `polish.ts`, `polish.css`, `WindowManager.ts`, `windowTheme.ts`, settings keys, dark/light contrast & reduced-motion audit) (`TH5`). |
| **Wave 2** | `WS67-3` | `ws67/settings-editor-and-preview` | Move `ThemeTokenEditor` out of modal into Settings with category tabs, Theme Bar (Save/Save As/Import/Export/Revert), and Compact Theme Preview Strip (`TH1`, `TH2`). Depends on `WS67-1`, `WS67-2`. |
| **Wave 2** (parallel) | `WS67-4` | `ws67/custom-css-and-agent-hook` | Managed custom CSS `<style>` layer, Settings + CodeMirror editing, safe kill-switch & palette reset command, approval-gated agent theme/CSS proposal support (`TH4`). Depends on `WS67-1`. |
