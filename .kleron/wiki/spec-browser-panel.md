---
title: 'Spec: Browser Panel (Preview 2.0 & Docked Insights)'
created: '2026-12-17T22:08:00.000Z'
updated: '2026-12-17T22:08:00.000Z'
---
**Status:** Cut to Board · **WS66** (`ws66/integration`) · **0.30.0 Public Beta (Flagship)** · 2026-12-17 · Related to [[early-0-30-0-tweaks-and-polish]], [[spec-agent-driven-preview]], [[spec-preview-hardening]], [[spec-experience-modes]], [[spec-0-30-0-qol-and-fixes]]

---

## 1. Why

Preview Mode 2.0 + Insights already give Kleron an embedded Electron `WebContentsView`, CDP console/network/storage inspection (`InsightsBridge`), element picking with source bindings (`picker.ts`, `source-binding.ts`), and agent preview MCP tools. Ahead of Kleron's first public beta, three structural upgrades transform it from "Chrome DevTools lite" into a uniquely agent-first **Browser** surface:

1. **Fragmented surface & heavy dual rendering.** Preview and Insights currently behave as two separate panels users have to arrange manually, risking duplicate heavy surfaces and awkward split juggling.
2. **Everyday browser expectations are missing.** Users expect tabs (e.g., middle-clicking an internal link to open in a new tab), responsive mobile breakpoints + DPI scaling presets, and built-in Accessibility auditing.
3. **Visual bug/UX feedback to agents is still manual.** Pointing an agent at *multiple* DOM elements at once, highlighting specific copy on screen, or explaining a 2-second animation/layout glitch requires awkward screenshots and walls of prose. Structured multi-node, text-highlight, and bounded 10–15 Hz region micro-recording annotations let users *show* an agent exactly what is wrong with surgical context efficiency.

---

## 2. Locked Design Decisions

| ID | Decision | Details |
|---|---|---|
| **BR1** | **Rebrand Preview → Browser** | Rename the user-facing panel title, commands, and docs from Preview to **Browser**. Keep internal panel ID (`preview`) or provide a seamless saved-layout/settings alias so existing workspace layouts, `panels.enabled.preview`, and `kleron_preview_*` MCP tools keep working without migration breakage. |
| **BR2** | **Docked / Undockable Insights (mutually exclusive)** | Insights docks inside the Browser panel by default (collapsible bottom or right pane) with a one-click **Undock to Panel** button; when standalone, it offers **Dock in Browser**. Enforce strict **mutual exclusion**: only docked OR standalone Insights can exist at once per space, preventing duplicate heavy rendering surfaces. |
| **BR3** | **In-panel page tabs with smart throttling** | Add a Browser tab strip (`+` new tab, URL bar per tab, middle-click internal link → open in new tab, close/reorder). The active tab binds to Insights and `kleron_preview_*` tools. Cap warm live `WebContentsView` instances (default `4`); older inactive tabs freeze/hibernate to metadata (URL, title, favicon, scroll pos) and restore cleanly on focus. |
| **BR4** | **Mobile resolution breakpoints & DPI scaling** | Add a user-facing responsive toolbar inside Browser (Desktop responsive, Tablet, common Mobile presets, custom `W×H`, portrait/landscape rotate, and DPR `1x` / `2x` / `3x`) wired directly into the existing `setViewportOverride` / CDP emulation path so user controls and `kleron_preview_viewport` stay in sync. |
| **BR5** | **Accessibility auditing in Insights** | Add an **Accessibility** tab inside Insights (available both docked and undocked) running on-demand / reload-triggered a11y audits against the active tab (contrast, ARIA, labels, landmarks, heading hierarchy, keyboard focusability), with click-to-highlight in Browser and one-click **Add to Review Tray** / **Send to Chat**. |
| **BR6** | **Review Tray → Send to Chat or Kanban Card** | Annotations accumulate in a lightweight **Review Tray** inside Browser (numbered pins + notes + attachments). One click dispatches the full structured bundle to the active Chat (or creates a Kanban card), avoiding noisy per-click chat spam while supporting multi-issue sweeps. |
| **BR7** | **Multi-DOM-node & Highlighted-Text annotations** | Extend the existing element picker (`picker.ts`, `source-binding.ts`) so users can mark **multiple DOM nodes** in one sweep (each with numbered pin overlay, selector, bounding box, DOM excerpt, and resolved source `file:line`) and **highlight rendered page text** (quote + DOM container + source binding), correlating each pin/highlight to user notes in the Review Tray. |
| **BR8** | **10–15 Hz micro-recordings (whole viewport OR marquee rectangle) + frame scrubber** | Add Start/Stop micro-recording (10–15 fps, bounded cap e.g. 10s) with two capture scopes: **Whole Viewport** or **Marquee Rectangle** (user drags a crop region to focus on one widget/glitch and slash vision token cost). After stopping, a **scrubbable frame strip** lets users step frame-by-frame, pick keyframes, and attach frame-pinned text annotations; Insights correlates console/network/DOM timestamps during the capture window and exports only annotated keyframes + timeline into the Review Tray. |

---

## 3. Architecture & Process Boundaries

Respect strict Electron process isolation (`src/main/` ↔ `src/preload/` ↔ `src/renderer/`, shared contracts in `src/shared/preview/`):

### 3.1 Browser Tabs & `PreviewSessionManager` (`BR3`)
- Extend `PreviewSessionManager` (`src/main/preview/`) so a project session manages an ordered list of `BrowserTab`:
  ```ts
  export interface BrowserTab {
    id: string
    url: string
    title: string
    faviconUrl?: string
    state: 'active' | 'warm' | 'hibernated'
    lastFocusedAt: number
    viewportOverride?: ViewportSpec | null
  }
  ```
- **Middle-click interception:** Intercept `webContents.setWindowOpenHandler` / renderer preload `auxclick` inside the Browser `WebContentsView` so middle-clicking an internal link opens a new tab inside the Browser panel (never a stray Electron popup window).
- **Throttling / hibernation:** Keep at most `browser.maxWarmTabs` (default `4`) live `WebContentsView`s per space. Least-recently-used inactive tabs destroy their `WebContentsView` and retain `url`/`title`/`faviconUrl`/`scrollY`; focusing a hibernated tab recreates the view and restores URL + scroll.
- **Insights & MCP binding:** `InsightsBridge` and `kleron_preview_*` always target the active tab's `webContents`. Switching tabs cleanly rebinds CDP listeners and updates `insightsFeed` without leaking listeners from prior tabs.

### 3.2 Mutually Exclusive Insights (`BR2`)
- Single source of truth in the preview/insights store:
  ```ts
  export type InsightsHostMode = 'closed' | 'docked' | 'panel'
  ```
- Transitions:
  - Opening Insights from Browser toolbar → `'docked'` (if `'panel'` was open, closes the standalone Dockview panel first).
  - Clicking **Undock** inside docked Insights → opens standalone `insights` panel via `useLayoutStore.resolvePosition` and sets mode to `'panel'`.
  - Clicking **Dock in Browser** on standalone panel (or closing standalone) → closes panel and transitions to `'docked'` (or `'closed'`).
  - Both host modes mount the exact same shared `<InsightsContent>` component so Console, Network, Storage, and Accessibility share 100% of state and UI.

### 3.3 Responsive Viewport & DPI (`BR4`)
- Share one `ViewportSpec` type in `src/shared/preview/`:
  ```ts
  export interface ViewportSpec {
    presetId?: string // 'responsive' | 'mobile-sm' | 'mobile-lg' | 'tablet' | 'desktop' | 'custom'
    width: number
    height: number
    deviceScaleFactor: 1 | 2 | 3
    mobile: boolean
    rotated?: boolean
  }
  ```
- Apply via CDP `Emulation.setDeviceMetricsOverride` in main, centering the emulated viewport with subtle device-frame chrome and zoom-to-fit when the emulated width exceeds the panel width.

### 3.4 Accessibility Auditing (`BR5`)
- Run audit in the active tab via CDP Accessibility domain + lightweight bundled ruleset (e.g., `axe-core` injected on-demand into the page context, never loaded until user clicks **Run Audit** or enables auto-audit).
- Structured output:
  ```ts
  export interface A11yFinding {
    id: string
    ruleId: string
    impact: 'critical' | 'serious' | 'moderate' | 'minor'
    summary: string
    helpUrl?: string
    selector: string
    snippet: string
    sourceBinding?: { file: string; line: number; column?: number }
  }
  ```
- Clicking a finding highlights the node in the Browser view; **Pin to Review** converts it directly into a Review Tray annotation item.

### 3.5 Annotation Suite & Micro-Recording Pipeline (`BR6`–`BR8`)
```ts
export type BrowserAnnotationItem =
  | {
      id: string
      index: number
      kind: 'dom-nodes'
      note: string
      nodes: Array<{
        selector: string
        tag: string
        rect: { x: number; y: number; w: number; h: number }
        htmlSnippet: string
        sourceBinding?: { file: string; line: number; column?: number }
      }>
    }
  | {
      id: string
      index: number
      kind: 'text-highlight'
      note: string
      quote: string
      selector: string
      sourceBinding?: { file: string; line: number; column?: number }
    }
  | {
      id: string
      index: number
      kind: 'micro-recording'
      note: string
      fps: 10 | 15
      durationMs: number
      scope: 'viewport' | 'region'
      cropRect?: { x: number; y: number; w: number; h: number }
      annotatedFrames: Array<{
        frameIndex: number
        timestampMs: number
        imagePath: string // stored in temp/artifact scratch, JPEG/WebP compressed
        caption: string
      }>
      correlatedEvents: Array<{
        timestampMs: number
        source: 'console' | 'network' | 'error'
        summary: string
      }>
    }
```

- **Micro-recording capture (`BR8`):**
  1. User chooses **Record Viewport** or **Record Region** (draws marquee rectangle overlay over the `WebContentsView` with live pixel dimensions shown).
  2. Main process captures frames at `10` or `15` Hz via `webContents.capturePage(cropRect)` (or CDP `Page.startScreencast` cropped to `cropRect`), writing compressed frames into an in-memory/temp ring up to `browser.microRecordingMaxSeconds` (default `10s`, hard cap `15s`).
  3. Simultaneously stamps the capture window `[t0, t1]` against `InsightsBridge` so console errors and failed network calls during the clip are auto-correlated by relative millisecond offset.
  4. Stopping opens the **Frame Scrubber** modal/drawer: scrub slider, play/pause, arrow-key frame stepping, **"Pin frame + note"** button.
  5. Only the **pinned keyframes** (or auto-sampled start/mid/end if none manually pinned) are attached to the Review Tray bundle — keeping vision context compact and ultra-legible for agents.

- **Review Tray Dispatch (`BR6`):**
  - Formats all tray items into a crisp markdown + image-attachment payload (with numbered pins, selectors, resolved source paths, quotes, and annotated keyframe timestamps + console events) and drops it into the active Chat composer or pre-fills a new Kanban card.

---

## 4. UI Surfaces, Settings, Palette & Shortcuts

### 4.1 Settings (`src/shared/settings/`)

| Key | Type | Default | `tier` | Description |
|---|---|---|---|---|
| `panels.enabled.preview` | `boolean` | existing (`nimble`) | existing | Enable the Browser panel (rebranded title). |
| `browser.insightsDefaultDock` | `'bottom' \| 'right'` | `'bottom'` | `'ungated'` (sub-setting of Browser) | Default dock position for Insights inside Browser. |
| `browser.maxWarmTabs` | `number` | `4` | `'ungated'` (sub-setting of Browser) | Max live Browser tabs kept warm in memory before hibernating inactive tabs (`min: 1, max: 8, step: 1`). |
| `browser.microRecordingFps` | `10 \| 15` | `10` | `'ungated'` (sub-setting of Browser) | Capture frame rate (Hz) for Browser micro-recordings. |
| `browser.microRecordingMaxSeconds` | `number` | `10` | `'ungated'` (sub-setting of Browser) | Max capture duration for a single micro-recording (`min: 3, max: 15, step: 1`). |

### 4.2 Palette & Shortcuts
- `Browser: Open / Focus` (replaces/aliases `Preview: Open`)
- `Browser: New Tab` / `Browser: Close Tab`
- `Browser: Toggle Docked Insights` / `Browser: Undock Insights`
- `Browser: Toggle Annotate Mode (DOM / Text)`
- `Browser: Start Micro-Recording (Viewport)` / `Browser: Start Micro-Recording (Region)`
- `Browser: Run Accessibility Audit`

---

## 5. Workstream & Card Cut

| Wave | Card | Branch | Scope |
|---|---|---|---|
| **Wave 1** | `WS66-1` | `ws66/rebrand-and-docked-insights` | Rebrand Preview → Browser (preserving ID/setting compat), extract `<InsightsContent>`, implement mutually exclusive docked/undocked Insights host mode (`BR1`, `BR2`). |
| **Wave 1** (parallel) | `WS66-2` | `ws66/tabs-and-throttling` | Multi-tab `PreviewSessionManager`, middle-click link → new tab interception, warm-tab cap + hibernation/restore, active-tab rebinding for Insights & MCP tools (`BR3`). |
| **Wave 2** | `WS66-3` | `ws66/responsive-and-a11y` | Responsive viewport & DPR toolbar synced with `setViewportOverride` (`BR4`) + Insights Accessibility audit tab with node highlight & Review Tray handoff (`BR5`). Depends on `WS66-1`, `WS66-2`. |
| **Wave 2** (parallel) | `WS66-4` | `ws66/review-tray-dom-text` | Review Tray UI + Chat/Kanban dispatch (`BR6`), multi-DOM-node numbered pin overlay with source bindings, and highlighted-text annotation capture (`BR7`). Depends on `WS66-1`, `WS66-2`. |
| **Wave 3** | `WS66-5` | `ws66/micro-recordings` | 10–15 Hz Start/Stop capture for whole viewport and marquee region crop, Insights event correlation, scrubbable frame strip + frame-pinned annotations → Review Tray (`BR8`). Depends on `WS66-4`. |
