---
title: 'Spec: Spaced Panels (UI 2.0)'
created: '2026-11-10T17:37:44.087Z'
updated: '2026-11-10T22:00:00.000Z'
---
# Spec: Spaced Panels (UI 2.0)

Branch: `experiment/ui-2-0`. Status: design agreed 2026-11-10 and refined the same day (S13–S20). Spike (WS9-29) done, findings in §9; nothing else built yet. Cut into cards WS9-29..38 under **WS9 Layout & Panels** (see §6). Experimental: the default look must not change, apart from the strip line (S8) and a strip shade drift of up to one step (S16). Builds on [[spec-theme-token-layer]].

**Branching (S18):** `experiment/ui-2-0` is the integration branch for this work and has no target version yet. Card branches are `ws9/<slug>`, cut from `experiment/ui-2-0` and merged back into it **locally**: no push, PR or GitHub merge unless asked. Pick a release only when spaced mode is ready to ship.

## 1. Goal

Dockview panels ignore the theme's corner radius, and panels sit flush, divided by 1px lines. This spec makes panels follow `shape.radius` and adds **panel spacing**: an optional gap so each panel reads as a rounded card on a canvas. Folder tabs stay, and gain a Chrome-style join into the panel.

Two modes, one set of rules:

- **Flush** (default): gap 0. Looks like today, plus a strip bottom line that opens under the active tab.
- **Spaced**: gap above 0. Panels are rounded cards on `surface.canvas`; titlebar and bottom bar sit on the canvas.

Non-goals: shadows or elevation tokens, a border-width token (K10), pill tabs, changing Dockview's layout model, any new settings-schema key.

## 2. What exists today

- `src/renderer/src/components/layout/PanelHost.vue:103` defines `kleronTheme` with only `name` and `className`. No `gap`.
- `PanelHost.vue:609–655` maps every `--dv-*` variable onto Nuxt UI tokens. Line 615 hardcodes `--dv-border-radius: 0px`. This is why panels ignore the radius.
- The tab strip is 32px, recessed with `color-mix(in oklab, var(--ui-bg) 91.5%, black)` (97% in light). The strip has `border-bottom: none` (line 673).
- Tabs round their top corners with `--ui-radius`. The active tab has a 1px `--kleron-tab-chrome` outline with no bottom border. Lines 694–760 are the state matrix; lines 820 onward repeat it per edge rail.
- Sashes are a 1px `--ui-border` line drawn with `::after`, `--ui-secondary` on hover.
- Shell: `TopMenu.vue` (`UHeader`, no bg of its own, height `--ui-header-height: 2.2rem`), `BottomBar.vue:3` (`border-t border-default bg-elevated/50`, `h-6`). The panel host is a `fixed` box in `App.vue:8–14`.
- Edge rails are created in `src/renderer/src/stores/layout.ts:587–592` and `:1877–1881` with `collapsedSize: 38`. Auto-hide hover logic is in `PanelHost.vue:465–572`.
- Native views (Preview, Artifact) are positioned by `src/renderer/src/composables/useNativeViewOverlay.ts`, which sends an integer rect through `previewSetBounds`. No corner radius is sent.
- Panel headers are inconsistent: `_shared/PanelHeader.vue` (`px-4 py-2`), Agents (`px-3 py-2`), Preview (`px-2 py-1 bg-muted`), Artifact (`px-2 py-1 bg-elevated`). Seven files use a scoped `.panel-body` class.
- `windowChrome()` in `src/shared/theme/select.ts:70` returns `surface.base` for both window background and titlebar.

## 3. Verified facts

**Dockview 6.6.1** (read from `node_modules/dockview-core`, not run):

- `DockviewTheme.gap` is a px **number**. It sets the gridview margin and the shell splitview margins, and Dockview adds gap compensation to edge-group collapsed sizes.
- `dockview-vue` watches the `theme` prop and calls `updateOptions`, which runs `updateTheme`. A reactive theme object updates the gap live.
- `DockviewTheme` also has `edgeGroupCollapsedSize` (default 35), `dndOverlayMounting`, `dndPanelOverlay: 'content' | 'group'`, `dndTabIndicator: 'line' | 'fill'`.
- The gap is only **between** groups. `.dv-shell` has no outer padding.
- Dockview ships a generic `.dockview-spaced` class. It forces a 44px strip, 20px radius, and repaints `.dv-content-container` in the strip colour. See S3.

**Chromium `corner-shape`** (probed against the project's Electron 45.2.1, Chromium 156):

- `CSS.supports` is true for `corner-shape`, the per-corner longhands, `scoop`, `squircle` and `superellipse()`.
- A scooped corner paints concave, and a border on that box follows the concave curve.
- The probe used offscreen software rendering. GPU compositing in the real app is unverified.

**Electron:** `WebContentsView.setBorderRadius(px)` exists in 45. It takes one number for all four corners.

## 4. Decisions

| # | Decision | Why / rejected alternative |
|---|---|---|
| S1 | Flush is the default. `shape.panelGap` defaults to `0px` | The work is experimental. Existing users see no change until they opt in. |
| S2 | Spaced mode is **derived**: gap above 0. No separate on/off key | One value, no state that can disagree with it. No settings-schema key and no experience-mode tier, because the value lives in `theme.overrides`. |
| S3 | Use `theme.gap` only. Do **not** adopt Dockview's `.dockview-spaced` class | The Kleron Dockview theme is intentionally exhaustive. The stock class overrides strip height, radius and content background. |
| S4 | Panel radius comes from the existing ladder (`--radius-xl`, tune in the spike). No new radius token | `shape.radius` already means "every radius is a multiple of this". Radius 0 gives square cards. |
| S5 | Panel rounding applies only in spaced mode | With gap 0, the default 0.25rem radius would round corners that touch each other. |
| S6 | New colour token `surface.canvas` | Themes should own the colour behind the panels. Rejected: a derived mix from `surface.base`, which the window chrome cannot read as hex. |
| S7 | Folder tabs stay. The tab strip sits on the canvas, and the card is the content area | User's choice. Today's recessed strip already is a canvas at gap 0, so both modes share one tab design. Rejected: pill tabs inside the card. |
| S8 | The strip has a bottom line everywhere except under the active tab, in both modes | In flush mode it is the panel's top edge. In spaced mode it is the card's top outline. |
| S9 | Active-tab flares use `corner-shape: scoop` on pseudo-elements, with the outline continuing through them | Borders follow the scoop, so the folder silhouette is continuous. No fallback: Kleron only runs on its bundled Chromium. Rejected: radial-gradient flares, which cannot carry a stroke cleanly. |
| S10 | The gap is parsed by one shared pure function, used by renderer and main | Dockview needs a px number, and main needs to know the mode for the window chrome. Rejected: reading computed padding in the renderer, which main cannot do. |
| S11 | Titlebar and bottom bar move onto the canvas only in spaced mode | Keeps flush identical to today. |
| S12 | No shadows on docked panels | K13 keeps shadows out of theming. Separation comes from canvas contrast and the 1px outline. |
| S13 | The card and tab outline is `border.base`. `--kleron-tab-chrome` becomes an alias for `var(--kleron-border-base)` in both colour modes | Today's hardcoded neutral-800/200 is exactly `border.base`'s default value, and that token's help text already says "Panel edges, dock splitters". The default look doesn't change, and themes now control the outline. Rejected: a new `border.panel` token, and leaving the colour raw. |
| S14 | Native views (Preview, Artifact) stay square in spaced mode (radius 0). The view rect stops short of the card's bottom edge by the panel radius and stays inside the 1px outline on the sides and bottom | Panel toolbars stay square, so only the card's bottom corners are rounded. `setBorderRadius` takes one value for all four corners and would leave notches under the toolbar. Native views paint above the DOM, so CSS cannot mask them. Rejected: rounding all four corners and accepting the notches; a square view with no inset, which overhangs the rounded corners. |
| S15 | In spaced mode, a collapsed edge rail is a bare tab strip on the canvas with no card. Expanded and auto-hide-hover rails are normal cards | An outlined card is too busy at 38px. |
| S16 | `surface.canvas` replaces the strip's `color-mix` in **both** modes. Each built-in theme's canvas hex is tuned to match today's 91.5%/97% mix as closely as possible | One strip-background rule instead of two. A drift of up to one ramp step in flush mode is acceptable. Rejected: flush keeping the exact mix. |
| S17 | Cards live in WS9 Layout & Panels | WS9 already owns panel chrome. Rejected: a new workstream. |
| S18 | `experiment/ui-2-0` is the integration branch. Card branches `ws9/<slug>` merge back into it locally | No release target until spaced mode proves itself. Rejected: committing straight to the experiment branch, and picking a version now. |
| S19 | The spike (unit 1) produces **findings only**. Its code is thrown away | Hardcoded CSS left over from a spike tends to survive cleanup. Units 2–5 rebuild it properly on tokens. |
| S20 | The "Panel spacing" control appears in every experience mode. Pop-out windows follow spaced mode with the same rules | It is a visual, reversible preference, like picking a theme, so it needs no tier table entry. Pop-outs read the same theme through the shared PanelHost and theme path. Rejected: Advanced-only, and pop-outs that are always flush. |

## 5. Design

### 5.1 Tokens

Add to `src/shared/theme/tokens.ts` and `themes.ts`:

- **`surface.canvas`**, cssVar `--kleron-surface-canvas`, colour, group `surface`. It must match today's strip mix within one ramp step for each built-in theme (S16). Starting values, tune in the spike:
  - Light: one step below white on the neutral ramp, as close as possible to today's 97% mix.
  - Dark (base 900): `neutral-950`.
  - Dim (base 950): black.
  - OLED (base black): ~~a lifted canvas (`neutral-950`)~~ black, the same as the base. The spike chose this (§9.1): a lifted canvas turned the flush strip into a grey band, and the card outline separates cards on its own.
- **`shape.panelGap`**, cssVar `--kleron-shape-panel-gap`, kind `length`, group `shape`, default `0px`. Label "Panel spacing".

Ids are a stability promise (K2). Both are public.

Add `panelGapPx(tokens): number` to `src/shared/theme/` (S10):

- Accepts a plain number with `px` or `rem` (rem × 16). Anything else returns 0. The override validator is kind-blind, so `banana` and `calc(...)` must fall back to flush.
- Clamp to a sane range (0–24).
- `isSpaced(tokens)` is `panelGapPx(tokens) > 0`.

### 5.2 Bridge and mode flag

- `src/renderer/src/theme/bridge.css`: expose the canvas as a Tailwind utility `bg-canvas`. Check how Nuxt UI registers `bg-default` and mirror it (likely `--background-color-canvas` in an `@theme inline` block). The variable block stays unlayered (K4).
- `applyTheme.ts` or `useThemeSync`: set `data-panel-spacing="flush" | "spaced"` on `<html>`, and write `--kleron-panel-gap-px` as a resolved px value. Include both in the pre-paint replay cache so first paint is right.
- `main.css`: add a Tailwind custom variant `spaced:` keyed on that attribute. Shell components then use classes such as `spaced:bg-canvas`, with no scoped CSS.

### 5.3 Dockview theme (`PanelHost.vue`)

- `kleronTheme` becomes a computed: `gap: panelGapPx`, `dndPanelOverlay: 'content'`. Recompute when the resolved theme changes.
- The host pads its outer edge by the same gap, so cards sit off the window edge.
- `--dv-tabs-and-actions-container-background-color` becomes `var(--kleron-surface-canvas)` in both modes. This replaces the raw `black` mix (S16). In flush mode the shade may shift slightly; show the difference in the spike.
- `--kleron-tab-chrome` (lines 623 and 658) becomes `var(--kleron-border-base)` in both colour modes (S13). The tab state matrix and the per-rail rules keep using the alias.
- Spaced mode only:
  - `.dv-content-container` gets the panel radius, a 1px `--kleron-tab-chrome` outline, and clips its content.
  - `.dv-groupview` background goes transparent so the canvas shows behind the strip.
  - Check whether any panel uses Dockview's always-render overlay (`.dv-render-overlay`). If so, round it the same way.
  - First-tab left inset is at least panel radius plus flare radius.
  - Drop-target overlays take the panel radius.
  - Collapsed edge rails (S15): no card radius, no outline, transparent content container. The strip sits straight on the canvas. Expanded and auto-hide-hover rails get the normal card treatment. Find which class or state marks a collapsed edge group in the spike.

### 5.4 Strip line and flares

Target: the line under the strip runs the full width and breaks only under the active tab. The active tab's outline rises out of that line through two concave flares.

- **Flush, agreed construction:** `box-shadow: inset 0 -1px 0 var(--kleron-tab-chrome)` on `.dv-tabs-and-actions-container`. A parent's inset shadow paints under its children, so the opaque active tab covers it. Inactive tabs and header buttons are transparent, so the line shows through. This assumes Dockview's wrappers between strip and tabs have no background. Verify in the DOM.
- **Spaced:** the line is the card's own top border, which sits in the content container, below the strip. To open it under the active tab, shift the strip down 1px (`translate: 0 1px`, no layout change) so the active tab's fill covers the border. If that works cleanly, use the same construction in flush mode (a `border-top` on the content container) and drop the inset shadow. If not, keep the shadow for flush. Do not use a tab overhang: the tab container clips overflow for scrolling.
- **Flares:** `::before` and `::after` on the active tab, each a square of side `--ui-radius` at the tab's bottom corners, panel-coloured, with `border-radius: 100%` and `corner-shape: scoop` on the corner facing away from the tab. Each carries the 1px outline on its curved edge only. At radius 0 they collapse to nothing.
- Hide flares on `.dv-tab-dragging`.
- A flare at the edge of a scrolled strip will clip. Accepted unless it looks bad.

### 5.5 Sashes

- Flush: unchanged.
- Spaced: no resting line. On hover and drag, a rounded bar in `--ui-secondary`, centred in the gap.

### 5.6 Shell

In spaced mode only (S11):

- `TopMenu.vue`: header background `bg-canvas`, via the `ui` prop.
- `BottomBar.vue`: `bg-canvas`, no `border-t`.
- `windowChrome()` returns `surface.canvas` for `background` and `titlebar` when `isSpaced`. Both `WindowManager` and `PopoutWindowManager` consume it.
- `PopoutShell.vue`: pop-outs follow spaced mode with the same rules (S20): gap, host padding, cards and canvas chrome. Confirm they reach the same `kleronTheme` computed and mode flag. Don't fork them.
- `Welcome.vue`: check it follows.

### 5.7 Native views

Panel toolbars stay square. The views stay square too (S14):

- Never call `setBorderRadius`. The view keeps radius 0 in both modes.
- In spaced mode, `useNativeViewOverlay.ts` shrinks the rect before sending it through `previewSetBounds`:
  - Bottom: inset by the resolved panel radius in px, so the view ends above the card's rounded bottom corners. A thin band of panel background shows below it.
  - Sides and bottom: also inset by the 1px outline width, so the view never paints over the card outline. Check in the spike whether the outline is drawn as `border` (inside the box) or `outline` (outside it), and adjust.
- Flush sends today's rect unchanged.
- It applies to both Preview and Artifact. Both go through the same composable.

### 5.8 Panel interiors

- Move Agents, Preview and Artifact headers onto `_shared/PanelHeader.vue`, with one padding and one background.
- Replace the scoped `.panel-body` class with utilities (see the no-scoped-CSS house rule).
- Panel roots stop setting their own `bg-default`; the content container owns the surface.

### 5.9 Settings and commands

- `SettingsAppearance.vue`: a "Panel spacing" control beside "Customize tokens", marked experimental and shown in every experience mode (S20). Options: Flush (0), Snug (4px), Comfortable (8px). It writes `theme.overrides['shape.panelGap']`. Custom values go through the token editor.
- Command palette: `Panel Spacing: Flush / Snug / Comfortable` (standing policy).

## 6. Work breakdown

One unit is one WS9 card. Every card branches from `experiment/ui-2-0` as `ws9/<slug>` and merges back locally (S18).

**Order.** `PanelHost.vue` is touched by units 1, 3, 4, 5 and 8, so those run strictly in sequence: 1 → 3 → 4 → 5 → 8. Unit 2 can run beside the spike; it ships the spike's starting canvas values and tunes them from the findings. Units 3, 6, 7 and 9 need unit 2. Units 6 and 7 can run beside the PanelHost chain. Unit 10 runs last, after everything else has merged.

| # | Card | Depends on | Done when |
|---|---|---|---|
| 1 | **Spike** (findings only, S19). Hardcode a gap and the spaced rules in `PanelHost.vue` on a throwaway branch. Check: collapsed, expanded and auto-hide edge rails (S15) and the class that marks a collapsed rail; maximize; drag overlays; pop-out windows; restored layouts; whether Dockview wrappers between strip and tabs have backgrounds; the 1px strip shift; flares under GPU compositing; whether `.dv-render-overlay` is used; border vs outline for the card edge (5.7); canvas values per variant, OLED especially. | none | A "Spike findings" section is added to this spec, open question 1 is closed, and the branch is deleted without merging. |
| 2 | **Tokens.** `surface.canvas`, `shape.panelGap`, `panelGapPx`, `isSpaced`, the `bg-canvas` bridge utility, the `data-panel-spacing` flag and `--kleron-panel-gap-px` (both in the pre-paint replay cache), the `spaced:` variant, Noctalia mapping, contrast pairs for text on canvas. | none (tune from 1) | `tokenRows.test.ts` and `resolve.test.ts` pass, plus a new `panelGapPx` test covering px, rem, junk, `calc()` and clamping. |
| 3 | **Dockview spacing.** Reactive `kleronTheme` (`gap`, `dndPanelOverlay`), host padding, card radius and outline, transparent groupview, canvas strip in both modes (S16), `--kleron-tab-chrome` → `border.base` (S13), collapsed-rail exception (S15), drop-target radius, first-tab inset. | 1, 2 | Changing the gap in the token editor updates live. Flush looks the same as today within one shade step. |
| 4 | **Strip line and flares**, top tabs only (5.4). | 3 | The line breaks only under the active tab in both modes. Flares are hidden while dragging and gone at radius 0. |
| 5 | **Sashes** in spaced mode (5.5). | 4 | No resting line in spaced mode. Hover and drag show a rounded `--ui-secondary` bar. Flush is unchanged. |
| 6 | **Shell.** TopMenu, BottomBar, `windowChrome()` for both window managers, pop-outs (S20), Welcome. | 2 | Spaced mode puts the titlebar, header and bottom bar on the canvas, in the main window and in pop-outs. Flush is unchanged. |
| 7 | **Native view inset** (5.7, S14). | 2 | In spaced mode, the Preview and Artifact views clear the card's rounded bottom corners and outline. No `setBorderRadius` call. Flush rect unchanged. |
| 8 | **Edge-rail tab variants** for the line and flares (left, right, bottom). Replaces the per-rail `border-bottom` rules. | 5 | Every rail edge matches the top-strip construction, and collapsed rails stay bare (S15). |
| 9 | **Settings control, palette commands, docs** (5.9). Update [[spec-theme-token-layer]] with both new tokens. | 2 | The control works in every experience mode, and the three palette commands write the override. |
| 10 | **Panel interior normalisation** (5.8). Last card. | 3 and all others merged | The Agents, Preview and Artifact headers use `PanelHeader`. No scoped `.panel-body` is left. Panel roots don't set their own `bg-default`. |

**Cards (cut 2026-11-10, label `spaced-panels`):** 1 → WS9-29, 2 → WS9-30, 3 → WS9-31, 4 → WS9-35, 5 → WS9-36, 6 → WS9-32, 7 → WS9-33, 8 → WS9-37, 9 → WS9-34, 10 → WS9-38.

Each card: `npm run lint && npm run typecheck`. `npm run lint` chains `audit:colours`, so no raw colours. Check the real exit code.

## 7. Verification

The app is Electron, so preview tools cannot render it. Visual checks happen in the user's dev instance, run from the main checkout. That checkout sits on `experiment/ui-2-0`, so merge a card locally before asking for a check.

- Flush with default radius: matches today apart from the strip line and a strip shade within one step (S16). Outline colour unchanged (S13).
- Flush with radius 0: square joins, no flares.
- Spaced at 4px and 8px, in light, dark, dim and OLED.
- Every built-in theme, plus a Noctalia import. Editing `border.base` recolours the card and tab outline.
- Rails collapsed (bare strip, S15), expanded and auto-hiding (cards). Maximized group. Tab drag between groups. Pop-out window in spaced mode (S20).
- Preview and Artifact panels in spaced mode: the view clears the card's rounded bottom corners and the outline. Toolbars are square.
- The Panel spacing control appears in Lite, Nimble and Advanced.

## 8. Open questions

1. ~~**Canvas values** per variant, especially OLED.~~ **Closed by the spike (§9.1):** light `neutral-100`, dark `neutral-950`, dim black, OLED black (not a lifted `neutral-950`).
2. **Spaced as default.** Revisit once the mode has been lived in. Not blocking.
3. **`squircle` corners** for cards are available in this Chromium. Out of scope here.

Closed 2026-11-10: native view corners (→ S14), the outline token (→ S13), canvas values (→ §9.1).

## 9. Spike findings (WS9-29, 2026-11-10)

**Method.** The spaced and flush rules were hardcoded into `PanelHost.vue`'s global `<style>` block on `ws9/spaced-panels-spike`. That block was then loaded into a harness: the real `dockview-core` 6.6.1 bundle and stylesheet, in a normal (not offscreen) window on the project's Electron 45.2.1. `app.getGPUFeatureStatus()` reported `gpu_compositing: enabled`. Token values came from the project's own `resolveTheme`. Tab parts copy `dockview-vue`'s unpositioned `.dv-vue-part` wrapper. Screenshots came from `capturePage`. Not covered: Nuxt UI preflight, the real panel bodies and Kleron's own header components. Those were read in the source instead. Following S19, the branch was deleted. The spike CSS is kept outside the repo as `/tmp/kleron-spike/spike.patch` for anyone who wants to see it in the dev app.

### 9.1 Canvas values (closes open question 1)

Today's strip is `color-mix(in oklab, base p%, black)`, which scales OKLab L, a and b by p. The figures below are OKLab ΔE across all seven built-in themes.

| Variant | Base | Today's mix | Canvas | ΔE vs today | Notes |
|---|---|---|---|---|---|
| Light | white | ≈ `#f5f5f5` | **`neutral-100`** | 0.001–0.011 | Identical by eye. `neutral-50` is further (≈0.015). |
| Dark | `neutral-900` | 0.017–0.020 from base | **`neutral-950`** | 0.049–0.061 | One step. The flush strip is visibly a little deeper than today. Accepted under S16. |
| Dim | `neutral-950` | ≈0.011 from base | **black** | ≈0.13 | The next stop below 950. OKLab stretches near-black, so the number looks large, but in sRGB it is ~`#0c0a09` → `#000`. Looks right in the screenshots. |
| OLED | black | black | **black** | 0 | See below. |

**OLED: black, not a lifted `neutral-950`.** A 950 canvas turns today's black flush strip into a grey band above black panels. That breaks S16 by a full stop in the default mode, and it is the inversion §5.1 warned about. With a black canvas, flush is unchanged. In spaced mode the black cards are separated by their 1px `border.base` (`neutral-800`) outline, which reads clearly. True black is the point of OLED. With S12 (no shadows), the outline is the separation by design. In OLED, `surface.canvas` equals `surface.base`.

Unit 2 should ship these values as the per-variant canvas. Dim and OLED go in `DARK_SURFACE_MAPPING`, like the other surfaces.

### 9.2 DOM and Dockview facts

- **The collapsed rail marker is `.dv-edge-collapsed`.** It sits on `.dv-groupview.dv-edge-group` (which also has `.dv-groupview-edge`), and Dockview toggles it in `EdgeGroupView.setCollapsed`. Dockview already sets `display: none` on a collapsed group's `.dv-content-container`, so S15 is mostly free: the rail is just the strip on the canvas. Auto-hide hover calls `edgeApi.expand()` and `collapse()` (`PanelHost.vue:491–560`), which toggle the same class, so hover-expanded rails get the card automatically. `fromJSON` restores the class (checked).
- **Rail header classes:** left rails `.dv-groupview-header-left`, right `-right`, bottom `-bottom` (column-reverse). Main-grid groups use `-top`. Unit 3 must scope the strip shift (below) to `-top` groups. In the spike it hit every strip, which pushes a bottom rail's strip away from its card. Unit 8 adds the per-edge shift.
- **The wrappers between strip and tabs have no background.** `.dv-scrollable` and `.dv-tabs-container` compute transparent, `.dv-void-container` and `.dv-right-actions-container` have no background rule, and Kleron's header buttons (`PanelActions`, `PanelTabAdd`) are `variant="ghost"`. Inactive tabs are transparent through `--dv-*-hiddenpanel-tab-background-color`.
- **Dockview puts the theme class on its own elements too.** These are the dockview root and `.dv-shell`, under the `.panel-host` element that already has it. A variable set only on the host is overridden by the inner scope. Every spaced-mode `--dv-*` override must target `.dockview-theme-kleron` (for example `html[data-panel-spacing='spaced'] .dockview-theme-kleron`).
- **Dockview draws its own separator line.** `.dv-view:not(:first-child)::before` paints `--dv-separator-border` (today `--ui-border`), separate from Kleron's sash `::after`. Spaced mode must clear both, or a 1px line runs down the middle of every gap. §5.5 only covers the sash.
- **`.dv-render-overlay` is used.** Widget panels set `renderer: 'always'` (`layout.ts:1819`, `WidgetPanel.vue:60`). The overlay is placed on the content container's **border box** (`getBoundingClientRect`) inside `.dv-shell`, and it paints above the strip. So an overlay with a visible top border keeps the line unbroken under the active tab, in both modes. Fix (verified): give the overlay a **transparent** border — `border-top` in flush, all four sides in spaced — plus the card radius and `overflow: hidden`. The content container's own border then shows through and opens normally.
- **Drop targets.** With `dndPanelOverlay: 'content'`, the dropzone mounts inside `.dv-content-container`, within the outline, and the card's `overflow: hidden` clips its outer corners. The panel radius on `.dv-drop-target-selection` only rounds the inner edges of a half-panel selection. That is a style choice; `radius - 1px` would be concentric.
- **Maximize** works: the maximized group's card fills the host inside the padding.
- **Scrolled strips.** The spec's first-tab inset (a margin on `.dv-tab:first-child`) scrolls away, so overflowing tabs slide over the card's rounded top-left corner. The overflow chevron also sits over the top-right corner. Put the inset on the strip as `padding-inline` of at least radius + flare on both sides, not as a margin on the first tab.
- Dockview's thin custom scrollbar (`.dv-scrollable .dv-scrollbar`, shown while resizing or on overflow) sits on the strip's bottom edge, so it now overlaps the line. Cosmetic.

### 9.3 Strip line: the 1px shift works in both modes

`translate: 0 1px` on `.dv-tabs-and-actions-container`, plus `position: relative; z-index: 1`, opens the content container's `border-top` cleanly under the active tab. This was checked at radius 0, 4 and 8, in flush and spaced, under GPU compositing. **Use this one construction for both modes and drop the inset shadow** (§5.4). It needs:

- **A transparent strip.** An opaque strip would cover the whole line once shifted. The canvas moves from `--dv-tabs-and-actions-container-background-color` to the host (`.panel-host` and the dockview root), with `--dv-group-view-background-color: transparent`. Then the canvas shows through the strip in both modes.
- In flush, `border-top` only, on non-edge groups. The content area becomes 1px shorter. In spaced, the full border.

### 9.4 Flares

- `corner-shape: scoop` with `border-top-left-radius: 100%` (left flare) or `border-top-right-radius: 100%` (right flare) renders correctly under GPU compositing. The 1px border follows the concave curve and joins the tab's side border and the strip line without a seam. The tabs container is its own composited layer (`transform: translate3d`), so this is the real compositing path.
- **Do not put the flares on `.dv-tab::before` or `::after`.** Dockview already uses both: `.dv-tab:not(:first-child)::before` draws the tab divider, and `.dv-tab:focus-within::after` (also `:focus`) draws the focus ring at `z-index: 5`. Put them on the tab part instead: `.dv-tab.dv-active-tab > .dv-vue-part::before` and `::after`. `.dv-vue-part` is unpositioned, so the flares position against `.dv-tab`, which is `position: relative`.
- Geometry: each flare is a square of side `r + min(r, 1px)` at `bottom: 0`, offset outward by the same amount, so it covers the tab's own 1px side border. `min()` makes it vanish at radius 0. Without it, `r + 1px` leaves a 1px stub.
- Hiding flares on `.dv-tab-dragging` works as specified.

### 9.5 Card edge and native views

- **The card edge is a `border`, inside the box.** `overflow: hidden` with the panel radius clips the content to an inner radius of `r - 1px`.
- `useNativeViewOverlay` measures `areaRef`, an element inside the panel body, so it is already inside the content container's border. **The sides and bottom need no 1px outline inset** (§5.7). The view rect only needs the bottom inset for the rounded corners: `r - 1px` is the exact inner radius, and the full radius (as written) is also fine.
- `sync()` rounds each edge with `Math.round`. At fractional DIP offsets, that can push the view half a pixel over the outline. Round inward instead: `ceil` the left and top, `floor` the right and bottom.

### 9.6 Corrections to other sections

- **Pop-outs do not use PanelHost or Dockview** (S20, §5.6). `PopoutShell.vue` renders one panel component straight into a flex column, under its own `bg-elevated` 34px titlebar, so the shared `kleronTheme` computed cannot reach them. Spaced pop-outs need their own small treatment in unit 6, using the `spaced:` variant: canvas background and titlebar, gap padding, and the panel wrapped in one rounded, outlined card with no tab strip. Native views are refused in pop-outs (`inPopout`), so §5.7 does not apply there.
- **S13 is not a no-op for every theme.** `--color-neutral-*` is Nuxt UI's alias for the theme's own neutral ramp (the stock grey is `--color-old-neutral-*`). So today's chrome is the theme's `neutral-800/200`, and that equals `border.base` in the default mapping. The two exceptions are **dim**, where the outline goes from `neutral-800` to `neutral-900` and gets fainter, and **high-contrast**, where it goes from `slate-800/200` to `slate-600/300` and gets much stronger. Both look like improvements, but they do change the look. Check them in unit 3's verification.
- **Spaced sashes (§5.5)** also need the separator variable cleared (§9.2).
