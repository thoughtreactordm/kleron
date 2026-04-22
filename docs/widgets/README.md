# Widget Developer Guide

AllUrBase widgets are small, composable UI units that live in the **bottom bar** of the application. They surface live data, trigger actions, or open flyout panels — all driven by a `manifest.json` and an optional JavaScript entry file.

---

## Table of Contents

1. [Architecture Overview](#architecture-overview)
2. [The Two-Tier System](#the-two-tier-system)
3. [Manifest Reference](#manifest-reference)
4. [Widget Types](#widget-types)
5. [The Bridge API (External Widgets)](#the-bridge-api-external-widgets)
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
AllUrBase App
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

Built-in widgets are part of the AllUrBase codebase. **End users cannot install built-in widgets** — they are authored by AllUrBase contributors.

### Tier 2 — External (Plugin) Widgets

External widgets are installed by users into `~/.allurbase/widgets/`. Each widget lives in its own directory and consists of:

- **`manifest.json`** — declares metadata, UI configuration, permissions, and behavior
- **`index.js`** (or custom entry) — JavaScript that runs inside a sandboxed iframe

The app discovers external widgets at startup by scanning `~/.allurbase/widgets/*/manifest.json`. Widgets whose manifests parse successfully and whose entry files exist are loaded automatically.

> External widget code runs in a sandboxed `<iframe srcdoc>` with only `allow-scripts`. It cannot access the DOM of the host app, Node.js APIs, or the filesystem. Communication happens entirely via the **Bridge API**.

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

When your `index.js` runs inside the sandboxed iframe, a global `bridge` object is injected automatically. Use it to communicate with the host application.

### `bridge.widgetId`

```js
bridge.widgetId // string — your widget's id from the manifest
```

### `bridge.setData(data)`

Push a plain object of key/value pairs to the host. The host merges this with the current widget state and uses it to update the trigger UI (labels, badges, tooltips) and the flyout.

```js
bridge.setData({ count: 42, status: 'ok', lastSeen: '2 min ago' })
```

- Values must be JSON-serializable.
- Keys should match the `bind` values in your manifest's `trigger`.

### `bridge.requestAction(action, ...args)`

Ask the host to perform a named action on your behalf. Currently handled internally; reserved for future capabilities.

```js
bridge.requestAction('openFile', '/path/to/file')
```

### `bridge.onRefresh(callback)`

Register a callback to be invoked whenever the host sends a refresh signal (on schedule or on focus).

```js
bridge.onRefresh(() => {
  fetchLatestData().then(data => bridge.setData(data))
})
```

### `bridge.onCommand(command, callback)`

Register a callback for a specific command name. Commands are sent when:
- The user clicks a thin widget whose `action.type` is `bridge-command`
- A context menu item with a matching `command` is activated

```js
bridge.onCommand('refresh', () => {
  fetchData().then(data => bridge.setData(data))
})

bridge.onCommand('reset', () => {
  bridge.setData({ count: 0 })
})
```

### Initialization Pattern

Your entry file runs once on load. Set initial data immediately, then register handlers:

```js
// 1. Set initial state
bridge.setData({ status: 'Loading…' })

// 2. Fetch data
fetch('https://api.example.com/status')
  .then(r => r.json())
  .then(data => bridge.setData({ status: data.status, count: data.count }))
  .catch(() => bridge.setData({ status: 'Error' }))

// 3. Handle refresh
bridge.onRefresh(() => {
  fetch('https://api.example.com/status')
    .then(r => r.json())
    .then(data => bridge.setData({ status: data.status, count: data.count }))
})
```

---

## Installing a Widget

1. Create a directory inside `~/.allurbase/widgets/` named after your widget (e.g. `my-status-widget`).
2. Place your `manifest.json` and `index.js` (or custom entry) inside it.
3. Restart AllUrBase. The widget will be discovered and loaded automatically.

**Directory layout:**

```
~/.allurbase/widgets/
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

Permissions are declared in `manifest.json` and enforced by the host. **Requesting a permission in the manifest does not guarantee it will be granted** — future versions of AllUrBase will prompt the user to approve permissions at install time.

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
  ├─ IPC → main process scans ~/.allurbase/widgets/
  ├─ manifest.json parsed + validated
  ├─ index.js read as string
  └─ registerExternal(manifest, code)
       ├─ buildBridgeHtml() wraps code in iframe document
       ├─ iframe created with srcdoc
       ├─ postMessage listeners attached
       ├─ refresh timer started (if manifest.refresh.interval)
       └─ widget:ready received → status = 'active'

RENDERING
  ↓
BottomBar → WidgetHost → WidgetSlot × N
  ├─ thin: trigger button only
  └─ rich: UPopover (trigger + flyout content)

REFRESH (if interval set)
  ↓
host sends host:refresh → bridge.onRefresh callback fires
  ↓
widget calls bridge.setData(newData)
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

- Confirm `~/.allurbase/widgets/<name>/manifest.json` exists and is valid JSON.
- Confirm `author` is set — it is required for external widgets.
- Confirm the `entry` file exists (defaults to `index.js`).
- Restart AllUrBase — discovery runs only at startup.
- Check the DevTools console for `[widgets]` prefixed warnings.

### Badge or label not updating

- Confirm the `bind` value in your manifest matches a key you pass to `bridge.setData()` exactly (case-sensitive).
- Confirm `bridge.setData()` is being called (add a `console.log` in the iframe — it surfaces in DevTools under the iframe's context).

### `fetch()` fails in my widget

- Add the target hostname to `permissions.network` in your manifest.
- Confirm the API supports CORS — the iframe runs in a browser context, not Node.js.

### My framework bundle doesn't run

- Ensure your build output is a single self-contained `.js` file with no `import` or `require` calls (all dependencies must be bundled).
- The iframe has no module loader. If your bundler outputs ES modules, configure it to output IIFE or UMD format.
- Check the iframe DevTools for syntax or runtime errors.

### Widget shows but data never loads

- Confirm your `index.js` calls `bridge.setData()` at least once on initialization.
- If you're using `bridge.onRefresh()` only, initial data won't appear until the first refresh fires. Call `bridge.setData()` at startup with placeholder values.
