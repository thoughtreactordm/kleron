# Widget Developer Guide

Kleron widgets are small, composable UI units that live in the **bottom bar** of the application. They surface live data, trigger actions, or open flyout panels — all driven by a `manifest.json` and an optional JavaScript entry file.

---

## Table of Contents

1. [Architecture Overview](#architecture-overview)
2. [The Two-Tier System](#the-two-tier-system)
3. [Manifest Reference](#manifest-reference)
4. [Widget Types](#widget-types)
5. [The Bridge API (External Widgets)](#the-bridge-api-external-widgets)
   - [Theming](#theming)
6. [Installing a Widget](#installing-a-widget)
7. [Examples: Framework-Specific Guides](#examples-framework-specific-guides)
   - [Vanilla JS](./guides/vanilla.md)
   - [Vue 3](./guides/vue.md)
   - [React](./guides/react.md)
   - [Svelte](./guides/svelte.md)
8. [Permissions](#permissions)
9. [Badge & Rule Expressions](#badge--rule-expressions)
10. [Settings Integration](#settings-integration)
11. [Lifecycle Reference](#lifecycle-reference)
12. [Troubleshooting](#troubleshooting)

---

## Architecture Overview

```
Kleron App
└── BottomBar
    └── WidgetHost (renders all active widgets)
        └── WidgetSlot × N
            ├── Trigger button (always visible)
            └── Flyout popover (rich widgets only)
                ├── Built-in: Vue component
                └── External: sandboxed iframe
```

Every widget — whether built into the app or installed by you — goes through the same rendering pipeline. The `WidgetHost` iterates `activeWidgets` from the store; each `WidgetSlot` resolves the manifest to decide what to render.

---

## The Two-Tier System

### Tier 1 — Built-in Widgets

Built-in widgets are Vue components registered at app startup. They have direct access to the Pinia store and all renderer APIs. The built-in `Clock` and `Pokemon` widgets are examples of this tier.

Built-in widgets are part of the Kleron codebase. **End users cannot install built-in widgets** — they are authored by Kleron contributors.

### Tier 2 — External (Plugin) Widgets

External widgets are installed by users into `~/.kleron/widgets/`. Each widget lives in its own directory and consists of:

- **`manifest.json`** — declares metadata, UI configuration, permissions, and behavior
- **`index.js`** (or custom entry) — JavaScript that runs inside a sandboxed iframe

The app discovers external widgets at startup by scanning `~/.kleron/widgets/*/manifest.json`. Widgets whose manifests parse successfully and whose entry files exist are loaded automatically.

> External widget code runs in a sandboxed iframe on its own `kleron-widget://<id>` origin (`allow-scripts allow-same-origin`, so it gets its own storage). It cannot access the DOM or CSS of the host app or Node.js APIs. Communication happens entirely via the **Bridge API** (`window.kleron`), and the host pushes its theme in rather than letting the widget read it (see [Theming](#theming)).

---

## Manifest Reference

Every widget — external or built-in — is described by a manifest conforming to the `WidgetManifest` interface.

```ts
interface WidgetManifest {
  id: string
  name: string
  author: string
  url?: string
  type: 'thin' | 'rich'
  icon: string
  entry?: string
  trigger: WidgetTriggerConfig
  action?: WidgetActionConfig
  menu?: WidgetMenuItem[]
  permissions?: WidgetPermissions
  refresh?: WidgetRefreshConfig
  flyout?: WidgetFlyoutConfig
}
```

### Top-Level Fields

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | `string` | Yes | Unique identifier. Use reverse-domain notation: `com.yourname.widgetname` |
| `name` | `string` | Yes | Human-readable display name shown in Settings |
| `author` | `string` | Yes | Your name or organization. Required for external widgets |
| `url` | `string` | No | Homepage or documentation URL for the widget |
| `type` | `'thin' \| 'rich'` | Yes | See [Widget Types](#widget-types) |
| `icon` | `string` | Yes | Lucide icon class, e.g. `i-lucide-clock`, `i-lucide-zap` |
| `entry` | `string` | No | Entry filename relative to widget directory. Defaults to `index.js` |

### `trigger`

Controls the appearance of the trigger button in the bottom bar.

```ts
interface WidgetTriggerConfig {
  label?: string | { bind: string }
  badge?: WidgetBadgeConfig
  tooltip?: { bind: string } | { static: string }
  pulse?: { bind: string }
}
```

| Field | Description |
|---|---|
| `label` | Static string or `{ bind: "dataKey" }` to display a data value |
| `badge` | Configures a numeric badge overlaid on the icon (see [Badge & Rule Expressions](#badge--rule-expressions)) |
| `tooltip` | Tooltip shown on hover — static string or bound to a data property |
| `pulse` | Animated pulse ring when `data[bind]` is truthy |

### `action`

Defines what happens when a **thin** widget's trigger is clicked.

```ts
interface WidgetActionConfig {
  type: 'bridge-command' | 'shell-open'
  command?: string   // Used with bridge-command
  url?: string       // Used with shell-open
}
```

- `bridge-command`: Sends a `host:command` message to the widget's iframe with the specified command name.
- `shell-open`: Opens a URL in the system's default browser. Requires `permissions['shell.openExternal']: true`.

### `menu`

Optional context menu shown on right-click of the trigger.

```ts
interface WidgetMenuItem {
  label?: string
  command?: string
  separator?: boolean
  confirm?: boolean
}
```

### `permissions`

Declares what the widget is allowed to do.

```ts
interface WidgetPermissions {
  network?: string[]
  'shell.openExternal'?: boolean
}
```

| Permission | Description |
|---|---|
| `network` | Array of allowed hostnames (e.g. `["api.github.com"]`). Requests to other origins are blocked. |
| `shell.openExternal` | Allow the widget to open URLs in the system browser |

### `refresh`

Controls automatic data refresh.

```ts
interface WidgetRefreshConfig {
  interval?: number   // Milliseconds between auto-refresh
  onFocus?: boolean   // Refresh when app window regains focus
}
```

When `interval` is set, the host sends `host:refresh` to the widget iframe on that cadence.

### `flyout`

Controls the flyout panel for **rich** widgets.

```ts
interface WidgetFlyoutConfig {
  width?: number    // Default: 280
  height?: number
}
```

---

## Widget Types

### `thin` — Trigger Only

A thin widget renders only a trigger button. It displays data (label, badge, tooltip) but has no flyout. Clicking it fires the `action` defined in the manifest.

Use thin widgets for: clocks, status indicators, notification counts, quick-launch buttons.

**Manifest example:**

```json
{
  "id": "com.example.status",
  "name": "Build Status",
  "author": "Example Corp",
  "type": "thin",
  "icon": "i-lucide-activity",
  "trigger": {
    "label": { "bind": "status" },
    "badge": {
      "bind": "failCount",
      "hideWhenZero": true,
      "color": {
        "default": "green",
        "rules": [
          { "when": "failCount > 0", "color": "red" }
        ]
      }
    },
    "tooltip": { "bind": "lastBuild" }
  },
  "refresh": { "interval": 30000 }
}
```

### `rich` — Trigger + Flyout

A rich widget renders a trigger button that, when clicked, opens a flyout popover. The flyout hosts either a Vue component (built-in only) or the widget's iframe (external).

Use rich widgets for: dashboards, data tables, settings panels, interactive tools.

**Manifest example:**

```json
{
  "id": "com.example.weather",
  "name": "Weather",
  "author": "Example Corp",
  "type": "rich",
  "icon": "i-lucide-cloud-sun",
  "trigger": {
    "label": { "bind": "temp" },
    "tooltip": { "static": "Current weather" }
  },
  "flyout": { "width": 300, "height": 200 },
  "refresh": { "interval": 300000, "onFocus": true },
  "permissions": { "network": ["api.open-meteo.com"] }
}
```

---

## The Bridge API (External Widgets)

When your `index.js` runs inside the sandboxed iframe, a global `kleron` object (`window.kleron`) is injected automatically. If you ship your own `index.html`, load it first with `<script src="/__kleron.js"></script>` in `<head>`. Use it to communicate with the host application.

### `kleron.widgetId`

```js
kleron.widgetId // string — your widget's id from the manifest
```

### `kleron.setData(data)`

Push a plain object of key/value pairs to the host. The host merges this with the current widget state and uses it to update the trigger UI (labels, badges, tooltips) and the flyout.

```js
kleron.setData({ count: 42, status: 'ok', lastSeen: '2 min ago' })
```

- Values must be JSON-serializable.
- Keys should match the `bind` values in your manifest's `trigger`.

### Privileged calls

These return promises and are checked against your manifest `permissions` in the main process. A denied call rejects.

```js
await kleron.fs.read('notes.txt')           // 'fs.widget' — confined to ~/.kleron/widgets/<id>/data/
await kleron.fs.write('notes.txt', 'hello') // 'fs.widget'
await kleron.fs.list('.')                   // 'fs.widget'
await kleron.settings.get('theme.name')     // 'settings.read' — non-sensitive keys only
await kleron.openExternal('https://…')      // 'shell.openExternal' — http(s) only
```

### `kleron.createContextCard({ title, summary, content, metadata? })`

Pin a context card into chat. Granted by default; set `permissions.contextCards: false` to opt out.

### `kleron.onRefresh(callback)`

Register a callback to be invoked whenever the host sends a refresh signal (on schedule or on focus).

```js
kleron.onRefresh(() => {
  fetchLatestData().then(data => kleron.setData(data))
})
```

### `kleron.onCommand(command, callback)`

Register a callback for a specific command name. Commands are sent when:
- The user clicks a thin widget whose `action.type` is `bridge-command`
- A context menu item with a matching `command` is activated

```js
kleron.onCommand('refresh', () => {
  fetchData().then(data => kleron.setData(data))
})

kleron.onCommand('reset', () => {
  kleron.setData({ count: 0 })
})
```

### Theming

You don't need to hand-roll a palette. Kleron pushes its painted theme into your iframe when the widget loads and again whenever the user changes theme, color mode, or a token override. The SDK writes it onto your `<html>` element for you:

- **CSS custom properties.** These are the same variables Kleron's own UI renders with, as concrete values:
  - **Surfaces:** `--ui-bg`, `--ui-bg-muted`, `--ui-bg-elevated`, `--ui-bg-accented`, `--ui-bg-inverted`
  - **Text:** `--ui-text`, `--ui-text-muted`, `--ui-text-dimmed`, `--ui-text-toned`, `--ui-text-highlighted`, `--ui-text-inverted`
  - **Borders:** `--ui-border`, `--ui-border-muted`, `--ui-border-accented`, `--ui-border-inverted`
  - **Accents:** `--ui-primary`, `--ui-secondary`, `--ui-success`, `--ui-info`, `--ui-warning`, `--ui-error`, `--ui-neutral`
  - **Ramps:** `--ui-color-<role>-50` … `--ui-color-<role>-950`
  - **Shape and type:** `--ui-radius`, `--radius-sm` … `--radius-4xl`, `--text-xs` … `--text-9xl`, `--font-sans`, `--font-mono`, `--default-transition-duration`
  - **Raw tokens:** every `--kleron-*` token behind the above
- **`color-scheme`** set to `light` or `dark`, so native controls and scrollbars match.
- **A `dark` or `light` class**, so Tailwind's `dark:` variant works if you bundle Tailwind.

```css
.card {
  background: var(--ui-bg-elevated);
  color: var(--ui-text);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
}
.card a { color: var(--ui-primary); }
```

The `index.js` wrapper already sets the body's font, size and text color from these variables. Leave your page background unset: when your `color-scheme` matches the app's, the iframe is transparent and the panel or flyout surface shows through.

For canvas, charts, or anything else that needs the colors in JS, use `kleron.theme` or `kleron.onTheme`. `onTheme` fires immediately if a theme has already arrived:

```js
kleron.onTheme(({ colorMode, vars }) => {
  chart.update({ background: vars['--ui-bg'], accent: vars['--ui-primary'], dark: colorMode === 'dark' })
})
```

Never try to read the parent's CSS. It is cross-origin and blocked.

### Initialization Pattern

Your entry file runs once on load. Set initial data immediately, then register handlers:

```js
// 1. Set initial state
kleron.setData({ status: 'Loading…' })

// 2. Fetch data
fetch('https://api.example.com/status')
  .then(r => r.json())
  .then(data => kleron.setData({ status: data.status, count: data.count }))
  .catch(() => kleron.setData({ status: 'Error' }))

// 3. Handle refresh
kleron.onRefresh(() => {
  fetch('https://api.example.com/status')
    .then(r => r.json())
    .then(data => kleron.setData({ status: data.status, count: data.count }))
})
```

---

## Installing a Widget

1. Create a directory inside `~/.kleron/widgets/` named after your widget (e.g. `my-status-widget`).
2. Place your `manifest.json` and `index.js` (or custom entry) inside it.
3. Restart Kleron. The widget will be discovered and loaded automatically.

**Directory layout:**

```
~/.kleron/widgets/
└── my-status-widget/
    ├── manifest.json
    └── index.js
```

To **disable** a widget without removing it, go to **Settings → Widgets** and toggle it off. Disabled widgets remain installed but are not rendered.

---

## Examples: Framework-Specific Guides

External widget entry files are plain JavaScript — any framework that can compile to a single self-contained `.js` file with no external module imports works.

See the individual guides:

- **[Vanilla JS](./guides/vanilla.md)** — No build step required
- **[Vue 3](./guides/vue.md)** — Compiled with Vite; custom elements or inline render
- **[React](./guides/react.md)** — Compiled with Vite; ReactDOM into iframe body
- **[Svelte](./guides/svelte.md)** — Compiled with SvelteKit/Vite; component into iframe body

---

## Permissions

Permissions are declared in `manifest.json` and enforced by the host. **Requesting a permission in the manifest does not guarantee it will be granted** — future versions of Kleron will prompt the user to approve permissions at install time.

### `network`

List the exact hostnames your widget needs to reach. Requests to other origins will fail with a network error.

```json
"permissions": {
  "network": ["api.github.com", "api.open-meteo.com"]
}
```

> The sandbox uses `allow-scripts` only. There is no additional CSP enforcement today, but `network` declarations establish the trust boundary and will be used for future policy enforcement.

### `shell.openExternal`

Set to `true` to allow the widget to open URLs in the system browser via `action.type: 'shell-open'`.

```json
"permissions": {
  "shell.openExternal": true
}
```

---

## Badge & Rule Expressions

Badges overlay a small colored dot or count on the widget icon. The `color.rules` array lets you change the badge color based on data values.

```ts
interface WidgetBadgeConfig {
  bind: string              // data key whose value is displayed
  hideWhenZero?: boolean    // hide badge when value is 0
  color?: {
    default: string         // color when no rules match
    rules?: WidgetBadgeRule[]
  }
}

interface WidgetBadgeRule {
  when: string   // expression: "propertyName operator value"
  color: string
}
```

### Expression Syntax

Rules are evaluated as `property operator value` where:

- `property` is a key in your widget's current `data`
- `operator` is one of: `>`, `<`, `>=`, `<=`, `==`, `!=`
- `value` is a number literal

```json
"badge": {
  "bind": "errorCount",
  "hideWhenZero": true,
  "color": {
    "default": "green",
    "rules": [
      { "when": "errorCount > 0",  "color": "red"    },
      { "when": "errorCount > 10", "color": "orange" }
    ]
  }
}
```

Rules are evaluated in order. The **last matching rule** wins.

Expressions are evaluated safely without `eval()` — only the `bind` property name in the current data object is accessible.

---

## Settings Integration

Users manage widgets in **Settings → Widgets**. The settings UI shows:

- All discovered built-in and external widgets
- A toggle to enable/disable each widget
- A link to the widget's `url` (if set in the manifest)

Widgets default to **enabled**. Disabling a widget removes it from the bottom bar and suspends any refresh timers, but does not uninstall it.

Widget enabled state is stored under the `widgets.enabled` settings key as a record of `{ [widgetId]: false }`. An absent entry means enabled.

---

## Lifecycle Reference

```
STARTUP
  ↓
register built-in widgets (Vue components + setup functions)
  ↓
loadExternalWidgets()
  ├─ IPC → main process scans ~/.kleron/widgets/
  ├─ manifest.json parsed + validated
  └─ registerExternal(manifest)
       ├─ iframe created with src = kleron-widget://<id>/
       │    (main serves index.html, or wraps index.js; SDK at /__kleron.js)
       ├─ postMessage listeners attached
       ├─ refresh timer started (if manifest.refresh.interval)
       └─ widget:ready received → host replies with host:theme

THEME CHANGE
  ↓
host re-sends host:theme to every widget → SDK updates <html> vars → onTheme fires

RENDERING
  ↓
BottomBar → WidgetHost → WidgetSlot × N
  ├─ thin: trigger button only
  └─ rich: UPopover (trigger + flyout content)

REFRESH (if interval set)
  ↓
host sends host:refresh → kleron.onRefresh callback fires
  ↓
widget calls kleron.setData(newData)
  ↓
host updates widget.data → Vue reactivity updates trigger UI

CLEANUP
  ↓
app unmount → disposeAll()
  ├─ clearInterval on refresh timers
  ├─ remove postMessage listeners
  └─ call dispose() on each built-in widget
```

---

## Troubleshooting

### Widget doesn't appear after install

- Confirm `~/.kleron/widgets/<name>/manifest.json` exists and is valid JSON.
- Confirm `author` is set — it is required for external widgets.
- Confirm the `entry` file exists (defaults to `index.js`).
- Restart Kleron — discovery runs only at startup.
- Check the DevTools console for `[widgets]` prefixed warnings.

### Badge or label not updating

- Confirm the `bind` value in your manifest matches a key you pass to `kleron.setData()` exactly (case-sensitive).
- Confirm `kleron.setData()` is being called (add a `console.log` in the iframe — it surfaces in DevTools under the iframe's context).

### `fetch()` fails in my widget

- Add the target hostname to `permissions.network` in your manifest.
- Confirm the API supports CORS — the iframe runs in a browser context, not Node.js.

### My framework bundle doesn't run

- Ensure your build output is a single self-contained `.js` file with no `import` or `require` calls (all dependencies must be bundled).
- The iframe has no module loader. If your bundler outputs ES modules, configure it to output IIFE or UMD format.
- Check the iframe DevTools for syntax or runtime errors.

### Widget shows but data never loads

- Confirm your `index.js` calls `kleron.setData()` at least once on initialization.
- If you're using `kleron.onRefresh()` only, initial data won't appear until the first refresh fires. Call `kleron.setData()` at startup with placeholder values.
