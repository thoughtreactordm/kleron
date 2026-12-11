---
title: 'Spec: Model Picker Upgrades'
created: '2026-12-11T00:35:00.000Z'
updated: '2026-12-11T02:11:00.000Z'
---
# Spec: Model Picker Upgrades

**Status:** Draft — Design Locked, 2026-12-10.  
**Source:** [[0-29-0-bug-fixes-tweaks-and-qol]] (Enhancements → Model Picker upgrades).  
**Related:** [[spec-settings-providers]], [[spec-experience-modes]].

---

## 1. Why

`AgentSelector.vue` is Kleron's unified model picker across Chat, Squad, Routing, and Settings, but as Kleron supports 9+ brands (Anthropic, OpenAI, Cursor, OpenRouter, Vercel Gateway, Ollama, Kimi, Antigravity, Kiro), switching between daily-driver models requires clicking across brand tabs or searching every time, and unused brands clutter the provider rail.

---

## 2. Locked Design Decisions

| # | Decision | Details |
|---|---|---|
| **MP1** | **New top rail page: Favorites & Recent** | Add a pinned top item on the vertical rail (`Quick` / star icon) rendering two `UCommandPalette` groups: **Favorites** and **Recent** (capped at **5** entries, automatically excluding models already in Favorites). |
| **MP2** | **Smart default landing page** | Opening the picker lands on **Favorites & Recent** automatically once the user has at least 1 favorite or recent model; when both are empty, it opens on the currently selected model's brand (today's behavior). |
| **MP3** | **Inline star UX & global persistence** | Every model row renders a trailing star toggle button in `AgentSelectorTrailing.vue` (visible on row hover/focus, always visible & highlighted when starred; stops click propagation so starring never closes the picker). Favorites and Recents are stored globally in user settings and filtered cleanly by each picker's `filter` prop. |
| **MP4** | **Dual-surface brand ordering & hiding** | Users can reorder and hide brands **both** inline on the picker rail (HTML5 drag-to-reorder + right-click `UContextMenu` → **Hide brand** + subtle bottom **Manage** trigger when brands are hidden) **and** in `Settings → Providers` (canonical drag list + visibility toggles + reset order). |
| **MP5** | **Picker-only hide scope** | Hiding a brand removes it from the rail and picker search across pickers (showing a quiet `"N hidden brands — Show"` footer link when search returns no matches). Existing chats, Familiars, and delegate routing keep working unaffected. |

---

## 3. Data Shapes & Settings Schema

Add to `src/shared/settings/types.ts`, `defaults.ts`, and `metadata.ts`:

```ts
// Settings keys
'models.favorites': string[]        // ordered list of composite agent/model IDs (same ID format as AgentSelector value-key)
'models.recent': string[]           // MRU list, max 5 persisted (auto-pruned on selection)
'models.brandOrder': string[]       // custom brand key order; unknown/new brands append in canonical BRAND_ORDER
'models.hiddenBrands': string[]     // brand keys hidden from model pickers (e.g. ['kimi', 'cursor'])
```

- **Defaults:** `[]` for all four keys.
- **Experience mode `minTier`:** `tier: 'ungated' // personal picker preference across all modes` (every mode uses `AgentSelector`).
- **Helper (`src/shared/models/pickerPrefs.ts`):**
  - `resolveBrandOrder(availableBrands: string[], customOrder: string[], hidden: string[]): { visible: string[]; hidden: string[] }`
  - `recordRecentModel(current: string[], modelId: string, cap = 5): string[]`
  - `toggleFavoriteModel(current: string[], modelId: string): string[]`
  - `buildQuickLists(allAgents, favorites, recent, hiddenBrands)`:
    - Filters `favorites` & `recent` against the picker's currently available/filtered agents.
    - Excludes hidden-brand models from **Recent**; keeps explicitly starred models visible in **Favorites** (with a subtle dimmed brand tag) OR unstars cleanly on click.
    - Removes any model present in `favorites` from `recent` so rows never duplicate on the Quick page.

---

## 4. UI Design (`AgentSelector.vue`, `AgentSelectorTrailing.vue`, `SettingsProviders.vue`)

### 4.1 Rail Updates (`src/renderer/src/components/shared/AgentSelector.vue`)
- **Top item (`__quick__`):** Icon `i-lucide-star` (or `i-lucide-sparkles`), label `Quick`, separated from brand items by a subtle horizontal divider (`border-b border-default my-1`).
- **Default active rail key on `open`:**
  - If `quickCount > 0` (≥ 1 visible favorite or recent after picker filters), default to `'__quick__'`.
  - Otherwise default to the currently selected model's brand (or first visible brand). Today's `defaultBrand()` (`AgentSelector.vue:668–673`) already falls back to the first available brand when the selected one isn't a rail key.
  - If the selected model's brand is **hidden**, still show the selected model: open on Quick if it has entries, otherwise on the first visible brand with a one-line "Current model is from hidden brand X — Show" cue. Never leave the user unable to see what's selected.
- **Rail drag-to-reorder:**
  - Brand rail items (never `__quick__`) are draggable (`draggable="true"`, drop indicator bar between tiles). Dropping persists `models.brandOrder` via `useSettingsStore().set('models.brandOrder', nextOrder)` (async, debounced — `stores/settings.ts:74–98`). Reuse `useOrderedGroups.ts` (native HTML5 DnD) for the drag logic.
  - Preserve `@mousedown.prevent` carefully on click without blocking HTML5 dragstart (apply focus preservation on click rather than blocking drag).
- **Rail context menu:**
  - Right-clicking any brand tile opens a `UContextMenu`:
    - `Move up` / `Move down` (keyboard-accessible fallback for drag)
    - `Hide <Brand>` (disabled if it's the last visible brand — at least 1 brand must stay visible)
    - `Manage brands…` (opens `Settings → Providers`)
- **Hidden brands footer cue:**
  - At the bottom of the rail (when `hiddenCount > 0`): compact ghost button/tooltip (`+N hidden`) opening a quick popover to unhide individual brands on the spot or jump to `Settings → Providers`.
  - In `#empty` search state when `hiddenMatchesCount > 0`: show `"No visible matches — N matches in hidden brands"` with a one-click **Show hidden for this search** toggle (ephemeral, resets when picker closes).

### 4.2 Row Star Action (`src/renderer/src/components/shared/AgentSelectorTrailing.vue`)
- Add an inline star `UButton` (`variant="ghost"`, `size="2xs"`, `i-lucide-star` filled/amber when favorited, outline/muted on row hover or `focus-visible`) with `aria-label="Favorite model"` / `"Remove from favorites"` and `aria-pressed`.
- Clicking calls `@click.stop.prevent="emit('toggle-favorite', itemId)"` so `UCommandPalette` does not select or close.
- On the **Favorites & Recent** page, show the model's brand label in `suffix` (just like global search does) so cross-brand favorites remain immediately distinguishable.
- Optional keyboard shortcut while the picker is open: `Cmd/Ctrl+D` toggles favorite on the currently highlighted row (documented in the picker footer hint).

### 4.3 `Settings → Providers` Integration (`src/renderer/src/components/settings/SettingsProviders.vue`)
- Enhance the existing `Settings → Providers` `InventoryList` (WS45): drive the brand order & visibility list from `AGENT_BRANDS` (covering `kimi` as well as all brands currently in `PROVIDER_BRANDS` at `utils/providerBrands.ts:20–29`). Keep `'other'` pinned at the bottom as a non-hideable fallback catch-all (shown in the picker only when uncategorized models exist).
  - Drag handle (plus Up/Down buttons for keyboard a11y) to reorder brands (`models.brandOrder`).
  - Trailing **Show in picker** `USwitch` (or eye toggle) synced with `models.hiddenBrands` (preventing hiding the last remaining brand).
  - Compact **Reset order** action when `models.brandOrder.length > 0` or `models.hiddenBrands.length > 0`.
  - **Model Picker** subsection showing quick clear buttons for **Clear recent models** and count of favorited models.

---

## 5. Palette, Shortcuts & Accessibility
- **Command Palette:** `Models: Manage Visible Brands` (opens `Settings → Providers`), `Models: Clear Recent Models`.
- **Accessibility (WCAG 2.2 AA):**
  - Star button has explicit `aria-label`, `aria-pressed`, and `group-focus-within:opacity-100 focus-visible:opacity-100` (never hover-only invisible focus).
  - Brand reordering has full keyboard alternatives (`Move up` / `Move down` in context menu and Settings).

---

## 6. Proposed Workstream & Card Cut

Suggested Workstream: **WS58 — Model Picker Upgrades** (integration branch: `ws58/integration` cut from `0-29-0/integration`, card branches `ws58/<slug>`).

| Order | Card | Scope |
|---|---|---|
| 1 | **WS58-1: Picker preferences settings & pure helpers** | `src/shared/settings/{types,defaults,metadata}.ts`, `src/shared/models/pickerPrefs.ts` + unit tests (ordering, hiding, recent dedupe, modes test) |
| 2 (parallel) | **WS58-2: Favorites & Recent top page + inline row star** | `AgentSelector.vue`, `AgentSelectorTrailing.vue`, recent recording on select, Quick page default-open logic + DOM tests |
| 2 (parallel) | **WS58-3: Rail brand drag-reorder, hide context menu & search cue** | `AgentSelector.vue` rail drag/context-menu/hidden popover + ephemeral "Show hidden in search" toggle + DOM tests |
| 3 (after 1) | **WS58-4: Settings → Providers brand order & visibility controls** | `SettingsProviders.vue` reorder handles, picker-visibility switches, reset & clear recents, Command Palette entries |
