# Widget Developer Guide

Kleron widgets are small UI units. Each one is a bottom-bar gadget, a Dockview panel, or both. A `manifest.json` declares the widget, and its code runs in a sandboxed iframe.

Building one, or asking an agent to? The short version is the wiki doc **`widget-sdk-reference`** (agents read it with `kleron_wiki_read`). The authoring kit is:

- **Typed SDK**: `kleron-widget://<id>/__kleron.d.ts`, kept in the repo at [`packages/widget-testing/kleron-widget.d.ts`](../../packages/widget-testing/kleron-widget.d.ts). See [Typed SDK](#typed-sdk).
- **UI kit**: `kleron-widget://<id>/__kleron.css`, controls styled like Kleron's own. See [UI kit](#ui-kit).
- **Dev loop**: widget dev mode and the `kleron_widget_reload` / `kleron_widget_logs` agent tools. See [Dev mode and the dev loop](#dev-mode-and-the-dev-loop).
- **Mock host**: [`@kleron/widget-testing`](../../packages/widget-testing/) for unit tests. See [Testing with the mock host](#testing-with-the-mock-host).

---

## Table of Contents

1. [Architecture Overview](#architecture-overview)
2. [The Two-Tier System](#the-two-tier-system)
3. [Manifest Reference](#manifest-reference)
4. [Widget Types](#widget-types)
5. [The Bridge API (External Widgets)](#the-bridge-api-external-widgets)
   - [Entry document](#entry-document)
   - [Theming](#theming)
   - [UI kit](#ui-kit)
   - [API version 2: project model, selection, panels, space](#api-version-2-project-model-selection-panels-space)
   - [API version 3: usage, chat draft, delegates, commands & companion backends](#api-version-3-usage-chat-draft-delegates-commands--companion-backends)
   - [Typed SDK](#typed-sdk)
   - [Dev mode and the live dev loop](#dev-mode-and-the-live-dev-loop)
   - [Testing with the mock host](#testing-with-the-mock-host)
6. [Installing a Widget](#installing-a-widget)
7. [Examples: Framework-Specific Guides](#examples-framework-specific-guides)
   - [Vanilla JS](./guides/vanilla.md)
   - [Vue 3](./guides/vue.md)
   - [React](./guides/react.md)
   - [Svelte](./guides/svelte.md)
8. [Permissions](#permissions)
   - [Content Security Policy](#content-security-policy)
9. [Badge & Rule Expressions](#badge--rule-expressions)
10. [Settings Integration](#settings-integration)
11. [Lifecycle Reference](#lifecycle-reference)
12. [Troubleshooting](#troubleshooting)

---

## Architecture Overview

A widget chooses its surfaces with `surfaces`: `"gadget"` (a bottom-bar trigger, plus a flyout when `type` is `"rich"`), `"panel"` (one Dockview panel), or both. The default is `["gadget"]`. A `panel` block with no `surfaces` field means both.

An enabled external widget starts in a hidden iframe and keeps running, so its badge can update before anyone opens it. The flyout and the panel borrow that same iframe and hand it back when they close. Moving between them does not reload the document.

```
Kleron
├── Bottom bar (gadget)
│   └── Trigger
│       └── Flyout (rich gadgets only)
└── Dockview (panel)
    └── One panel per widget

Enabled external widget
└── One hidden iframe at kleron-widget://<id>/
    borrowed by the open flyout or panel
```

A panel-only widget (`"surfaces": ["panel"]`) has no bottom-bar trigger. Widget panels open from the command palette (`Open <title> Widget`) or the add-panel picker. The tab shows the widget icon and `panel.title`, or `name` when `title` is omitted. Widget panels cannot be popped out to a separate window.

---

## The Two-Tier System

### Tier 1: Built-in Widgets

Built-in widgets are Vue components registered at app startup. They have direct access to the Pinia store and renderer APIs. `clock`, `todo`, and `pokemon` are the built-in ids.

Built-in widgets ship with Kleron. Those three ids are reserved: an external folder that uses one is rejected.

### Tier 2: External Widgets

External widgets are folders under `~/.kleron/widgets/<id>/`. The folder name is the widget id. A folder contains:

- **`manifest.json`**: metadata, surfaces, permissions, and trigger behavior
- **An entry document**: `index.html`, or a script (`index.js` by default) that Kleron wraps
- **Any other files** the document loads (scripts, CSS, images, fonts, `.wasm`)

Discovery runs at startup, from **Settings → Widgets → Reload**, and from the palette command **Widgets: Reload Custom Widgets** (you can bind that command to a shortcut). A folder that fails validation is listed under **Skipped** with the exact error. Discovery fails closed: any invalid field rejects the whole widget.

> External code runs in a sandboxed iframe (`allow-scripts`, `allow-same-origin`, and `allow-forms` with CSP `form-action 'none'`) on its own `kleron-widget://<id>` origin. It has its own `localStorage` and IndexedDB. It cannot touch Kleron's DOM, CSS, Node, or Electron. Talk to the host through `window.kleron`. The host pushes the theme in (see [Theming](#theming)).

#### Starting from something that works

You rarely need to start from an empty folder. Kleron can write the folder for you, show what the widget may do, and turn it on in one step:

- **Make this a widget…** in an HTML artifact's **More actions** menu. Inline scripts move into files and CDN scripts and stylesheets are copied into `vendor/`, because a widget may only run its own files. Hosts the page still reaches (`fetch`, images) become its `network` permission, never more than the artifact itself could reach. The consent step lists anything that won't carry over, such as inline `onclick=` handlers. The widget goes in the project (`.kleron/widgets/`, shared through the repo) or in `~/.kleron/widgets/`. Creating it counts as trusting it. Edit a project widget's files and Kleron asks you to trust it again before the change runs.

The **build-kleron-thin-widget** and **build-kleron-rich-widget** agent skills (in `docs/widgets/skills/`) scaffold a widget from a few questions.

---

## Manifest Reference

An external widget's `manifest.json` must match this shape. Built-in widgets are not installed from this file and do not declare `apiVersion`.

`apiVersion` is `1`, `2`, or `3`. Versions are strictly additive: `1` and `2` widgets keep working unchanged. The `model.read` permission, `panel.singleton: false`, and the [version 2 members](#api-version-2-project-model-selection-panels-space) need `2` or higher. Host agent capabilities (`usage.read`, `chat.draft`, `delegate.run`), manifest `commands`, and optional companion `backend` processes ([version 3](#api-version-3-usage-chat-draft-delegates-commands--companion-backends)) need `3`.

```ts
interface WidgetManifest {
  apiVersion: 1 | 2 | 3
  id: string
  name: string
  author: string
  url?: string
  type: 'thin' | 'rich'
  icon: string
  entry?: string
  surfaces?: Array<'gadget' | 'panel'>
  panel?: WidgetPanelConfig
  commands?: WidgetCommandConfig[] // apiVersion 3
  backend?: WidgetBackendConfig // apiVersion 3
  trigger?: WidgetTriggerConfig
  action?: WidgetActionConfig
  menu?: WidgetMenuItem[]
  permissions?: WidgetPermissions
  refresh?: WidgetRefreshConfig
  flyout?: WidgetFlyoutConfig
}

interface WidgetCommandConfig {
  id: string // ^[a-z][a-z0-9-]*$, unique within the widget
  title: string // shown in the command palette as "<Widget Name>: <title>"
  icon?: string
}

interface WidgetBackendConfig {
  entry: string // relative path confined inside the widget folder
  runtime?: 'node' | 'system-node' // default 'node' (Electron built-in Node)
  mcp?: boolean | { entry?: string } // dual-channel stdio MCP server
  env?: string[] // explicit env var allowlist requested from the user
  restartPolicy?: 'never' | 'on-failure'
}

interface WidgetTriggerConfig {
  label?: string | { bind: string }
  badge?: WidgetBadgeConfig
  tooltip?: { bind: string } | { static: string }
  pulse?: { bind: string }
}

interface WidgetBadgeConfig {
  bind: string
  hideWhenZero?: boolean
  color?: {
    default: string
    rules?: { when: string; color: string }[]
  }
}

type WidgetActionConfig =
  | { type: 'bridge-command'; command: string }
  | { type: 'shell-open'; url: string }

type WidgetMenuItem =
  | { label: string; command: string; confirm?: boolean }
  | { separator: true }

interface WidgetPanelConfig {
  title?: string
  defaultSlot?: 'left' | 'right' | 'bottom'
  minWidth?: number
  minHeight?: number
  singleton?: boolean // default true; false needs apiVersion 2
}

interface WidgetPermissions {
  network?: string[]
  'fs.widget'?: boolean
  'settings.read'?: boolean
  'shell.openExternal'?: boolean
  contextCards?: boolean
  'model.read'?: ('kleron.card' | 'kleron.doc')[] // apiVersion 2+
  'usage.read'?: boolean // apiVersion 3
  'chat.draft'?: boolean // apiVersion 3
  'delegate.run'?: {
    maxTier?: 'local' | 'cheap' | 'standard' // default 'cheap'; 'strong' rejected
    readOnly?: true // strictly read-only in v3.0 (false rejected)
  }
  'backend.process'?: boolean // apiVersion 3 (required when `backend` is declared)
}

interface WidgetRefreshConfig {
  interval?: number // milliseconds, at least 1000
  onFocus?: boolean
}

interface WidgetFlyoutConfig {
  width?: number  // default 280
  height?: number // omit to size to content, up to 400px
}
```

### Top-Level Fields

| Field | Type | Required | Description |
|---|---|---|---|
| `apiVersion` | `1 \| 2 \| 3` | Yes | `3` for new widgets; `1` and `2` still load. A missing or other value is rejected. |
| `id` | `string` | Yes | `^[a-z][a-z0-9-]*$`: a lowercase letter, then lowercase letters, digits, and hyphens. No dots. Must equal the folder name. `clock`, `todo`, and `pokemon` are reserved. |
| `name` | `string` | Yes | Non-empty display name. |
| `author` | `string` | Yes | Non-empty. |
| `url` | `string` | No | An `http:` or `https:` link, shown as **Source** in Settings → Widgets. Any other value is refused when clicked. |
| `type` | `'thin' \| 'rich'` | Yes | `thin`: trigger only. `rich`: trigger plus a flyout. |
| `icon` | `string` | Yes | An Iconify name, normally Lucide (`"i-lucide-newspaper"`). |
| `entry` | `string` | No | Path relative to the widget folder. No `..` and no absolute path. See [Entry document](#entry-document). |
| `surfaces` | `('gadget' \| 'panel')[]` | No | Default `["gadget"]`, or `["gadget", "panel"]` when `panel` is set and `surfaces` is omitted. |
| `panel` | `object` | No | Its presence opts into the panel surface. |
| `commands` | `array` | No | **apiVersion 3.** Command-palette entries (`<Widget Name>: <title>`) dispatching `id` to `kleron.onCommand`. |
| `backend` | `object` | No | **apiVersion 3.** Optional local companion process (requires `permissions["backend.process"]: true`). |
| `trigger` | `object` | Unless panel-only | Required for a gadget. A panel-only widget (`"surfaces": ["panel"]`) may omit it. |
| `action` | `object` | No | Thin widgets only. Rejected when `type` is `"rich"`. |
| `menu` | `array` | No | Right-click menu on the trigger. |
| `permissions` | `object` | No | Granted once the user approves them. See [Permissions](#permissions). |
| `refresh` | `object` | No | `interval` is milliseconds, at least `1000`. `onFocus` refreshes when the Kleron window regains focus. |
| `flyout` | `object` | No | Rich widgets. Width defaults to 280. With no `height`, the flyout sizes to its content, up to 400px. |

### `trigger`

Every field is optional. The object itself is required unless the widget is panel-only.

| Field | Description |
|---|---|
| `label` | A string, or `{ "bind": "<dataKey>" }` to show a value from `kleron.setData`. |
| `badge` | A value overlaid on the icon. See [Badge & Rule Expressions](#badge--rule-expressions). |
| `tooltip` | `{ "bind": "<dataKey>" }` or `{ "static": "<text>" }`. Defaults to the widget name. |
| `pulse` | `{ "bind": "<dataKey>" }`. A truthy value shows a pulsing dot. |

### `action`

Runs when a **thin** trigger is clicked. A rich trigger opens its flyout instead, and a manifest that sets `action` on a rich widget is rejected.

- `{ "type": "bridge-command", "command": "<name>" }` delivers `<name>` to `kleron.onCommand` listeners.
- `{ "type": "shell-open", "url": "https://…" }` opens the URL in the browser. The URL must be `http:` or `https:`, and the manifest must set `permissions["shell.openExternal"]` to `true`.

Put this folder at `~/.kleron/widgets/docs-link/` (the folder name matches `id`):

```json
{
  "apiVersion": 1,
  "id": "docs-link",
  "name": "Docs",
  "author": "Example",
  "type": "thin",
  "icon": "i-lucide-external-link",
  "trigger": {
    "tooltip": { "static": "Open the docs" }
  },
  "permissions": { "shell.openExternal": true },
  "action": {
    "type": "shell-open",
    "url": "https://example.com/docs"
  }
}
```

### `menu`

Shown on right-click of the trigger. Each item has a `label` and a `command`. Set `confirm` to `true` to ask before the command is sent. A separator is `{ "separator": true }`. Choosing an item delivers `command` to `kleron.onCommand`. The `menu` array:

```json
[
  { "label": "Refresh", "command": "refresh" },
  { "separator": true },
  { "label": "Clear", "command": "clear", "confirm": true }
]
```

### `panel`

A `panel` block opts the widget into a Dockview panel. Omit `surfaces` and the widget is both a gadget and a panel. Set `"surfaces": ["panel"]` for a panel with no bottom-bar trigger.

`title` is the tab title (the palette command is `Open <title> Widget`). Without it, the tab and the command use `name`. `defaultSlot` is `"left"`, `"right"`, or `"bottom"`. `minWidth` and `minHeight` are pixels. A widget panel cannot be popped out.

There is one panel per widget unless an `apiVersion: 2` manifest sets `"singleton": false`. Then the panel picker's `+` opens another panel once the first is docked. Each further panel is `widget:<id>:<n>` and runs its own copy of the widget, with its own `kleron.panel.params`. The first panel, the flyout and the bottom-bar badge share one copy.

This folder is `~/.kleron/widgets/notes/`. `panel` is set and `surfaces` is omitted, so the widget is a gadget and a panel:

```json
{
  "apiVersion": 1,
  "id": "notes",
  "name": "Notes",
  "author": "Example",
  "type": "rich",
  "icon": "i-lucide-notebook-pen",
  "panel": {
    "title": "Notes",
    "defaultSlot": "right",
    "minWidth": 320,
    "minHeight": 240
  },
  "trigger": {
    "tooltip": { "static": "Notes" }
  },
  "flyout": { "width": 320 }
}
```

### `refresh`

`interval` is how often the host sends `host:refresh`, in milliseconds, at least `1000`. `onFocus: true` also sends it whenever the Kleron window regains focus. Handle it with `kleron.onRefresh`.

### `flyout`

Used by rich widgets. A thin trigger has no flyout. `width` defaults to 280. Leave `height` unset and the flyout sizes to its content, up to 400px. A set `height` is a fixed pixel height.

---

## Widget Types

`type` describes the gadget. It is separate from [surfaces](#architecture-overview): a thin or rich widget can also dock a panel.

### `thin`: Trigger Only

A thin widget renders a trigger and no flyout. The trigger shows the label, badge, tooltip, and pulse from `trigger`. Clicking it runs `action`, when one is set.

Use a thin widget for a clock, a status, a count, or a button that opens a URL or runs a command.

Put this folder at `~/.kleron/widgets/status-check/`:

```json
{
  "apiVersion": 1,
  "id": "status-check",
  "name": "Build Status",
  "author": "Example",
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

### `rich`: Trigger + Flyout

Clicking a rich trigger opens the flyout. If that widget's panel is already open, the click brings the panel forward instead. The widget is shown in one place at a time, and the flyout and the panel share one iframe.

Put this folder at `~/.kleron/widgets/weather/`:

```json
{
  "apiVersion": 1,
  "id": "weather",
  "name": "Weather",
  "author": "Example",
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

The SDK is `window.kleron`, injected as `/__kleron.js`. These are its members:

| Member | Role |
|---|---|
| `kleron.widgetId` | This widget's manifest `id`. |
| `kleron.theme` | The latest `WidgetTheme`, or `null` before the first one arrives. |
| `kleron.setData(obj)` | Merge data the trigger binds read. |
| `kleron.createContextCard(payload)` | Pin a context card into chat. |
| `kleron.onRefresh(cb)` | Listen for `host:refresh`. Returns an unsubscribe function. |
| `kleron.onCommand(command, cb)` | Listen for one command name. Returns an unsubscribe function. |
| `kleron.onTheme(cb)` | Listen for theme updates. Returns an unsubscribe function. |
| `kleron.fs.read` / `write` / `list` | Files under the widget's `data/` directory. |
| `kleron.settings.get(key)` | Read an allowlisted setting. |
| `kleron.openExternal(url)` | Open an `http:` or `https:` URL. |
| `kleron.request(name, args)` | The generic form of the calls above. |
| `kleron.log(...args)` | Write to the widget's dev log, which `kleron_widget_logs` reads. A no-op unless [dev mode](#dev-mode-and-the-dev-loop) is on. |

Version 2 adds `kleron.model`, `kleron.select`, `kleron.panel` and `kleron.space` ([below](#api-version-2-project-model-selection-panels-space)). Version 3 adds `kleron.usage`, `kleron.chat.draft`, `kleron.delegate`, `kleron.backend`, and manifest palette commands ([below](#api-version-3-usage-chat-draft-delegates-commands--companion-backends)). [`__kleron.d.ts`](#typed-sdk) types every member.

Each `on*` registration returns a function that removes that listener. You can register any number of listeners for an event. A listener that throws does not stop the others.

The `fs`, `settings`, `openExternal`, and `request` calls return promises. Kleron's main process checks them against `permissions`. A rejection is an `Error` whose message is `denied`, `not found`, `too large`, `write failed`, `error`, or `timeout` (no answer within 30 seconds).

### Entry document

The widget is served from `kleron-widget://<id>/`, a separate origin from Kleron.

If the folder contains `index.html`, that file is the document and is served as-is. Load the SDK in `<head>` before any widget code:

```html
<script src="/__kleron.js"></script>
<link rel="stylesheet" href="/__kleron.css">
```

Otherwise Kleron wraps `entry` (default `index.js`) in a small HTML page. That page loads `/__kleron.js` and the [UI kit](#ui-kit) first, then the entry as a classic `<script>`. Ship one self-contained IIFE bundle, with no `import`. The kit gives the wrapper's `<body>` Kleron's font, text size, and text color; your own `index.html` gets them by linking `/__kleron.css`.

Any file in the folder is served from the widget origin: `/assets/app.js`, `/style.css`, images, fonts, `.wasm`. An `index.html` can use `<script type="module" src="/app.js">` and import other files in the same folder.

A symlink inside the folder that points outside it is refused. The widget folder itself may be a symlink, so you can keep the project somewhere else and link it into `~/.kleron/widgets/<id>`.

If the SDK never connects (a common case is an `index.html` that never loads `/__kleron.js`), the widget is marked failed after 15 seconds. Settings → Widgets, the widget's panel, and a toast all say why.

### `kleron.widgetId`

```js
kleron.widgetId // string, the manifest id
```

### `kleron.theme`

The current theme, or `null` until the host sends the first one. Shape: `{ colorMode: 'light' | 'dark', vars: Record<string, string> }`. `vars` holds the concrete CSS values listed under [Theming](#theming).

### `kleron.setData(obj)`

Merges a plain JSON-serializable object into the widget's data. Trigger `bind` keys read from that data. Keep the payload under about 64K characters; a larger one is dropped. Call it at startup with placeholder values so the trigger has something to show:

```js
kleron.setData({ count: 0, status: 'Loading…' })
```

### `kleron.createContextCard(payload)`

```js
kleron.createContextCard({
  title: 'Build Status',
  summary: 'main is green',
  content: 'Last build passed.',
  metadata: { branch: 'main' }
})
```

`title`, `summary`, and `content` are required. `metadata` is an optional JSON object. This is granted by default. Set `permissions.contextCards` to `false` to opt out.

### `kleron.onRefresh(cb)`

Called when the host sends `host:refresh`: on `refresh.interval`, and on window focus when `refresh.onFocus` is true.

```js
const stop = kleron.onRefresh(() => {
  load().then((data) => kleron.setData(data))
})
```

### `kleron.onCommand(command, cb)`

Called when a thin `action` of type `bridge-command` uses that command name, when a `menu` item with that `command` is chosen, or when an `apiVersion: 3` manifest `commands` palette entry with that `id` is invoked.

```js
kleron.onCommand('refresh', () => {
  load().then((data) => kleron.setData(data))
})

kleron.onCommand('clear', () => {
  kleron.setData({ count: 0 })
})
```

### `kleron.onTheme(cb)`

Fires immediately if a theme has already arrived, then on every theme or color-mode change.

```js
kleron.onTheme(({ colorMode, vars }) => {
  chart.update({
    background: vars['--ui-bg'],
    accent: vars['--ui-primary'],
    dark: colorMode === 'dark'
  })
})
```

### Privileged calls

```js
await kleron.fs.read('notes.txt')
await kleron.fs.write('notes.txt', 'hello')
await kleron.fs.list('.') // [{ name, dir }, ...]
await kleron.settings.get('theme.name')
await kleron.openExternal('https://example.com')
await kleron.request('fs.read', { path: 'notes.txt' })
```

`kleron.fs.*` needs `permissions["fs.widget"]: true`. Paths stay inside `~/.kleron/widgets/<id>/data/`. Each file is at most 5 MB (`too large` past that). `list` defaults to `'.'` and returns `{ name, dir }` entries.

`kleron.settings.get` needs `permissions["settings.read"]: true`. The key must be one of:

- `appearance.colorMode`
- `theme.name`
- `theme.darkSurface`
- `editor.fontSize`
- `editor.fontFamily`
- `editor.tabSize`
- `editor.formatOnSave`

`kleron.openExternal` needs `permissions["shell.openExternal"]: true`. The URL must be `http:` or `https:`.

`kleron.request(name, args)` is the same calls: `fs.read`, `fs.write`, `fs.list`, `settings.get`, and `shell.openExternal`.

### Theming

You don't need a hand-rolled palette. The host pushes the theme when the widget loads and again whenever the theme or color mode changes. The SDK writes it onto the widget's `<html>`:

- **CSS custom properties**, the same ones Kleron's UI uses, as concrete values:
  - **Surfaces:** `--ui-bg`, `--ui-bg-muted`, `--ui-bg-elevated`, `--ui-bg-accented`, `--ui-bg-inverted`
  - **Text:** `--ui-text`, `--ui-text-muted`, `--ui-text-dimmed`, `--ui-text-toned`, `--ui-text-highlighted`, `--ui-text-inverted`
  - **Borders:** `--ui-border`, `--ui-border-muted`, `--ui-border-accented`, `--ui-border-inverted`
  - **Accents:** `--ui-primary`, `--ui-secondary`, `--ui-success`, `--ui-info`, `--ui-warning`, `--ui-error`, `--ui-neutral`
  - **Ramps:** `--ui-color-<role>-50` through `--ui-color-<role>-950`
  - **Shape and type:** `--ui-radius`, `--radius-xs` through `--radius-4xl`, `--text-xs` through `--text-9xl`, `--font-sans`, `--font-mono`, `--default-transition-duration`
  - **Raw tokens:** every `--kleron-*` token behind the above
- **`color-scheme`** set to `light` or `dark`, so native controls and scrollbars match.
- **A `light` or `dark` class** on `<html>`. Tailwind's `dark:` variant works if the widget bundles Tailwind.

Kleron supports light and dark mode. Write styles that work in both.

```css
.card {
  background: var(--ui-bg-elevated);
  color: var(--ui-text);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
}
.card a { color: var(--ui-primary); }
```

Leave the page background unset. The iframe is transparent, so the panel or flyout surface shows through.

For canvas or charts, read `kleron.theme.vars['--ui-primary']` or use `kleron.onTheme`. The iframe is cross-origin, so `window.parent.document` and `getComputedStyle` on the parent throw. Read colors from `kleron.theme` or from the variables on your own document.

### UI kit

An iframe can't use Nuxt UI, so Kleron serves `/__kleron.css` on every widget origin: base styles plus `k-` classes that copy Nuxt UI's buttons, fields, tables, badges, cards and empty states at the density Kleron's panels use. They read the theme variables above, so they follow the theme and light/dark mode with no code. Link it after the SDK:

```html
<link rel="stylesheet" href="/__kleron.css">
```

| Component | Classes |
|---|---|
| Button | `k-btn` + variant `k-outline`, `k-soft`, `k-subtle`, `k-ghost`, `k-link` (solid by default) + colour `k-secondary`, `k-success`, `k-info`, `k-warning`, `k-error`, `k-neutral` (primary by default) + size `k-xs`, `k-lg`, `k-square` (icon only). `disabled` dims it. |
| Badge | `k-badge` + the same variants and colours; sizes `k-sm`, `k-lg`. |
| Fields | `k-input`, `k-select`, `k-textarea` (+ `k-xs`), `k-checkbox`; `k-field` around a `k-label`, the control and a `k-field-help` or `k-field-error` line; `aria-invalid="true"` for the error ring. |
| Table | `k-table` inside a scrolling `k-table-wrap`; `k-compact`, `k-table-hover`, `tr[aria-selected="true"]`, `td.k-table-empty`. |
| Empty state | `k-empty` (+ `k-outline`) holding `k-empty-icon`, `k-empty-title`, `k-empty-description`, `k-empty-actions`. |
| Layout | `k-card` (`k-card-header`, `k-card-body`, `k-card-footer`), `k-stack`, `k-row`, `k-separator`, `k-muted`, `k-dimmed`, `k-highlighted`. |

```html
<button class="k-btn">Save</button>
<button class="k-btn k-neutral k-outline">Cancel</button>
<span class="k-badge k-success k-subtle">In stock</span>
```

Everything is in `@layer kleron`, so any CSS the widget writes wins without a specificity fight.

### Initialization Pattern

The entry runs once when the iframe starts. Set placeholder data, then register listeners. The host in a `fetch` URL has to be listed in `permissions.network`.

```js
kleron.setData({ status: 'Loading…', count: 0 })

function load() {
  return fetch('https://api.example.com/status')
    .then((r) => r.json())
    .then((data) => kleron.setData({ status: data.status, count: data.count }))
    .catch(() => kleron.setData({ status: 'Error' }))
}

load()
kleron.onRefresh(load)
```

---

### API version 2: project model, selection, panels, space

A manifest with `"apiVersion": 2` gets these members as well. A version 1 widget doesn't have them.

The project model is Kleron's own data, read-only: the board's cards as `kleron.card` and the wiki's docs as `kleron.doc`. A card's record id is its `taskId`, a ULID such as `01M97AW8S6SWP4P9GB6WRMFR6Z` (its `WS1-3` style id is `data.workstreamId`), and a doc's is its vault-relative name (`notes/setup`). Each record's `data` holds the card's or doc's fields plus its markdown body as `$body`. Cards and docs change through the board, the wiki and their agent tools, never through a widget.

```js
// The types the widget may read: { types: [{ id, label, titleField, schema, relations }] }
const { types } = await kleron.model.types()

// One page of records: { records: [{ ref, title, data }], nextCursor, total }
const page = await kleron.model.query({
  typeId: 'kleron.card',
  filter: { status: 'In Progress' },
  sort: [{ field: 'order', dir: 'asc' }],
  limit: 50
})
const card = await kleron.model.get({ typeId: 'kleron.card', recordId: '01M97AW8S6SWP4P9GB6WRMFR6Z' })

// Changes made anywhere (the board, the wiki, an agent, a file edit).
// Each call gets that type's changes: [{ typeId, recordIds, kind, renames? }].
// An empty recordIds means "re-read the type".
const off = kleron.model.subscribe('kleron.card', (changes) => refresh())

// Pin a record to chat as an entity card.
await kleron.select({ typeId: 'kleron.card', recordId: '01M97AW8S6SWP4P9GB6WRMFR6Z' })

// This panel's id and params, and their changes (replays the current ones).
kleron.panel.onParams((params) => render(params))

// The open project: { id, name } only, never a path. null with no project open.
kleron.onSpace((space) => (title.textContent = space?.name ?? ''))
```

- `model.types`, `query`, `get` and `subscribe` need the type id in `permissions["model.read"]`. `model.types` lists only the types the widget may read.
- `query` takes `filter` (field → value; an array value matches any of its items, and an array field matches if it contains the value), `search` (case-insensitive, over string fields), `sort`, `limit` (default 50, at most 200) and the previous page's `nextCursor`.
- `select` needs `model.read` on the type, and `contextCards` not set to `false`.
- Calls go to the project that is open. A record's `ref.spaceId` is filled in by Kleron, and a `spaceId` the widget passes is ignored.

### API version 3: usage, chat draft, delegates, commands & companion backends

A manifest with `"apiVersion": 3` unlocks host-mediated agent capabilities, command-palette actions, and optional local companion processes without weakening the iframe sandbox. Version 1 and 2 widgets never see these members.

#### Provider usage (`usage.read`)

Read Kleron's normalized account-level usage windows and credit balances without touching credentials:

```js
const claude = await kleron.usage.get('claude') // ProviderUsageSnapshot | null
const all = await kleron.usage.getAll()        // Partial<Record<AgentBrand, ProviderUsageSnapshot>>
```

Supported brands: `'claude'`, `'cursor'`, `'ollama'`, `'openai'`, `'openrouter'`, `'vercel-gateway'`, `'kimi'`, `'antigravity'`, `'kiro'`, `'muse'`.

#### Interactive chat handoff (`chat.draft`)

Open or focus the active chat composer in the widget's space, prefill a prompt (up to 100k chars), and pin up to 20 context cards for the user to review and send. Kleron never auto-submits the draft:

```js
await kleron.chat.draft({
  prompt: 'Review these blocked cards and suggest a plan.',
  contextCards: [
    { title: 'Blocked Cards', summary: '2 blocked', content: '- WS55-6\n- WS55-7' }
  ]
})
```

#### Bounded read-only delegates (`delegate.run`)

Invoke Kleron's delegator for bounded, strictly read-only AI tasks scoped to the widget's space:

```js
const { jobId } = await kleron.delegate.run({
  prompt: 'Summarize the 5 most urgent open cards.',
  taskClass: 'read-digest', // 'read-digest' | 'search' | 'writing' | 'reasoning' | 'review'
  maxTier: 'cheap',         // clamped to min(requested, manifest grant, global widgets.delegateMaxTier)
  timeoutSeconds: 45        // default 60, max 120
})
const result = await kleron.delegate.await(jobId)
const jobs = await kleron.delegate.status(jobId) // or status() for all of this widget's jobs
await kleron.delegate.cancel(jobId)
```

Guardrails enforced in `main`:
- Strictly read-only (`readOnly: false` is rejected at manifest validation; shell/bash tools are disabled).
- `'strong'` tier is never reachable; effective tier is clamped to `min(requested, manifest.maxTier ?? 'cheap', settings['widgets.delegateMaxTier'])`.
- Per-widget quotas: max 2 concurrent jobs (`concurrency_limit`) and max 10 jobs per 60 seconds (`rate_limited`).
- Jobs are attributed to `widget:<id>` in Kleron's Agents panel so users can inspect activity/cost, and all active jobs are cancelled immediately if the widget is disabled, unloaded, or revoked.

#### Manifest palette commands (`commands`)

Declare top-level `"commands"` in `manifest.json`:

```json
"commands": [
  { "id": "refresh-pulse", "title": "Refresh Pulse", "icon": "i-lucide-refresh-cw" }
]
```

While the widget is enabled, Kleron registers `<Widget Name>: <title>` in the command palette. Invoking it starts the widget if needed and dispatches `id` to `kleron.onCommand(id, cb)`.

#### Companion backends & dual-channel MCP (`backend` + `backend.process`)

An `apiVersion: 3` widget (global `~/.kleron/widgets/<id>/` or hash-pinned project-local `.kleron/widgets/<id>/`) can declare an optional local companion process:

```json
"backend": {
  "entry": "backend.cjs",
  "runtime": "node",
  "mcp": true,
  "env": ["MY_WIDGET_FLAG"],
  "restartPolicy": "on-failure"
},
"permissions": {
  "backend.process": true
}
```

- **Built-in Node vs. `system-node`:** `"runtime": "node"` (default) runs the script with Electron's built-in Node (`ELECTRON_RUN_AS_NODE=1`) so users need no external Node installation. Opt into `"runtime": "system-node"` only when your companion depends on native addons or system Node ABI.
- **Confinement & sanitized env:** `backend.entry` (and `backend.mcp.entry`) must be a relative path confined inside the widget folder (escaping symlinks are rejected). Companions never inherit Kleron's full `process.env` or secrets — only minimal OS vars (`PATH`, `HOME`, `TMPDIR`), Kleron-owned vars (`KLERON_WIDGET_ID`, `KLERON_WIDGET_DATA_DIR`, `KLERON_BACKEND_MODE`), and variables explicitly allowlisted in `backend.env`.
- **Channel 1 — Widget UI JSON-RPC (`KLERON_BACKEND_MODE=rpc`):** Kleron spawns `backend.entry` over stdio using newline-delimited JSON-RPC 2.0:
  - Widget calls `await kleron.backend.call('pulse.snapshot', { spaceName }, timeoutMs?)` → companion receives `{"jsonrpc":"2.0","id":1,"method":"pulse.snapshot","params":{"spaceName":"..."}}` on stdin and writes `{"jsonrpc":"2.0","id":1,"result":{...}}\n` (or `{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"..."}}\n`) to stdout.
  - Companion pushes server-initiated events as JSON-RPC notifications (no `id`): `{"jsonrpc":"2.0","method":"pulse:note-added","params":{...}}\n` → delivered to `kleron.backend.onEvent('pulse:note-added', cb)`.
  - Lifecycle status: `await kleron.backend.status()` and `kleron.backend.onStatus(cb)` report `{ state: 'stopped' | 'starting' | 'running' | 'crashed', error? }` (`onStatus` replays the latest status).
  - Non-JSON stdout lines and all stderr lines are captured into `kleron_widget_logs` with `source: 'backend'`.
- **Channel 2 — Companion MCP server (`backend.mcp`):** Set `backend.mcp: true` (Kleron spawns `backend.entry --mcp` with `KLERON_BACKEND_MODE=mcp`) or `backend.mcp: { "entry": "mcp.cjs" }` (spawns the dedicated entry with `KLERON_BACKEND_MODE=mcp`). Kleron registers it as a managed stdio MCP server named `widget-<id>` (attributed as `widget:<id>` in Settings → MCP and tool approval prompts) and exposes its tools to CLI/ACP agents and delegates under standard approval gates. Project-local widget MCP servers are scoped strictly to their owning space and withdrawn immediately on hash mismatch, disable, or global kill switch (`widgets.allowBackends`).
- **Crash recovery & restarts:** `restartPolicy: "on-failure"` applies exponential backoff (capped at 5 consecutive crashes). Users can restart any companion via **Widgets: Restart Widget Backend** or **Settings → Widgets**.

### Typed SDK

`kleron-widget://<id>/__kleron.d.ts` holds the SDK's TypeScript types. The repo copy, [`packages/widget-testing/kleron-widget.d.ts`](../../packages/widget-testing/kleron-widget.d.ts), is the source of truth: Kleron's tests fail when the SDK and the types disagree. Save it next to your sources and reference it:

```ts
/// <reference path="./kleron-widget.d.ts" />
const page = await kleron.model.query<{ title: string; status: string }>({ typeId: 'kleron.card' })
```

It is a global script, so `kleron` and `window.kleron` are typed everywhere it is included. Types live in the `KleronWidget` namespace (`KleronWidget.ModelRecord`, `KleronWidget.Theme`, ...).

### Dev mode and the live dev loop

**Settings → Widgets → Widget dev mode** (or **Widgets: Toggle Widget Dev Mode** in the palette) is off by default. While it is on:

- **Link a dev widget in situ** (no copying into `~/.kleron/widgets/`): run **Widgets: Link Dev Widget…** (and remove with **Widgets: Unlink Dev Widget…**):
  - **Watched build folder (`dist/`):** point at a local folder containing `manifest.json`. Kleron watches it and auto-reloads open widget frames whenever a rebuild finishes.
  - **Vite dev server (HMR):** point at a local `manifest.json` plus a loopback URL (`http://localhost:<port>` or `http://127.0.0.1:<port>`). Kleron loads the iframe from Vite for instant HMR while redirecting `/__kleron.js`, `/__kleron.css`, and `/__kleron.d.ts` automatically and keeping origin-checked `postMessage` intact. Production `kleron-widget://` CSP is never relaxed.
- **Unified dev logs (`ui` + `backend`):** Kleron records each custom widget's iframe console output, uncaught errors, and unhandled rejections (`source: "ui"`), plus companion process stdout, stderr, and lifecycle events (`source: "backend"`). Objects passed to `console.*` print as JSON, and `kleron.log(...)` writes to the same log.
- **Agent tools:**
  - `kleron_widget_reload({ id })` reloads the widget (re-reading a changed manifest first) and reports what it logged while starting. It says when the manifest fails validation or the user has to approve new permissions.
  - `kleron_widget_logs({ id, level?, source?, limit?, clear? })` returns the unified log, oldest first. Filter by `level` (`"error"`, `"warning"`, `"all"`) and `source` (`"ui"`, `"backend"`, `"all"`).

An agent's loop is: edit the files, `kleron_widget_reload`, read the errors, fix, reload. The log keeps the newest 300 entries per widget, for this run of Kleron.

### Testing with the mock host

[`@kleron/widget-testing`](../../packages/widget-testing/) is a mock host for unit tests outside Kleron (`apiVersion: 1 | 2 | 3`, default `3`). `createMockHost(options)` returns a `kleron` object with the SDK's members, the dispatcher's permission checks and error messages, model paging, delegate tier clamping, and companion backend stubs:

```ts
import { createMockHost } from '@kleron/widget-testing'

const host = createMockHost({
  permissions: {
    'model.read': ['kleron.card'],
    'usage.read': true,
    'chat.draft': true,
    'delegate.run': { maxTier: 'cheap', readOnly: true },
    'backend.process': true
  },
  model: {
    types: [{ id: 'kleron.card', idField: 'taskId' }],
    records: { 'kleron.card': [{ taskId: 'card-1', title: 'Checkout', status: 'Todo' }] }
  },
  delegate: { handler: () => '1 open card: Checkout' },
  backend: { handlers: { 'pulse.snapshot': () => ({ notes: [] }) } }
})
const undo = host.install() // globalThis.kleron = host.kleron
await myWidgetLogic()
undo()
expect(host.calls.filter((c) => !c.ok)).toEqual([])
```

The host records what the widget did (`data`, `contextCards`, `selections`, `openedUrls`, `chatDrafts`, `delegateRuns`, `delegateCancelled`, `backendCalls`, `calls`, `logs`, `files`, `subscriptions`) and drives the host side (`refresh()`, `command()` / `triggerCommand()`, `setTheme()`, `setSpace()`, `setParams()`, `putRecord()`, `deleteRecord()`, `emitModelChange()`, `setUsage()`, `emitBackendEvent()`, `setBackendStatus()`). `await host.flush()` settles pending calls. Kleron's own tests check that its members match the real SDK's for v1, v2, and v3.

## Installing a Widget

### One-click install (recommended)

Open **Settings → Widgets → Install Widget…** or run **Widgets: Install Widget…** from the command palette. Choose one of three sources:

1. **Local folder:** pick any directory containing a valid `manifest.json`.
2. **`.zip` archive:** select a packaged `.zip` (validated with zip-slip confinement, symlink rejection, and file/size caps).
3. **Git repository URL:** paste an `https://`, `ssh://`, or `git@host:owner/repo` URL (shallow-cloned with `.git` stripped).

Kleron stages the files into a temporary directory, runs fail-closed manifest and path-confinement validation, guards against overwriting an existing widget unless confirmed (preserving its `data/` folder on overwrite), copies it atomically into `~/.kleron/widgets/<id>/`, and opens the risk-tiered consent modal before enabling it.

### Manual & project-local installation

- **Global folder:** place the widget at `~/.kleron/widgets/<id>/` (the folder name must equal `manifest.id`), then click **Reload** in **Settings → Widgets** or run **Widgets: Reload Custom Widgets**.
- **Project-local folder:** commit a widget under `<project>/.kleron/widgets/<folder>/`. Kleron hash-pins every file in the folder (including companion backend scripts) when you trust it; any subsequent file change revokes trust immediately and stops any running companion or delegate until you re-trust the new hash.

```
~/.kleron/widgets/
└── workspace-pulse/
    ├── manifest.json
    ├── index.html
    ├── app.js
    └── backend.cjs
```

A rejected folder shows under **Skipped** with the validation error. An enabled widget that never connects shows **Failed to load** on its row, in its panel, and in a toast.

Turn a widget off from the same settings page. It stays installed and stops running (stopping its iframe, timers, companion backend, MCP registration, and any active delegates). Turn it on and it starts fresh.

The widget folder may be a symlink. A symlink inside the folder that points outside it is refused.

---

## Examples: Framework-Specific Guides

Two ways to ship code:

- **Wrapped entry (default).** Kleron loads `index.js` (or `entry`) as a classic script. Build one self-contained IIFE bundle. It cannot use `import`.
- **Your own `index.html`.** Load `/__kleron.js` first. You can then use `<script type="module">` and import other files in the widget folder.

Bundle every dependency into the folder. `permissions.network` does not allow a remote script. Inline `<script>` blocks are blocked. See [Content Security Policy](#content-security-policy).

- **[Vanilla JS](./guides/vanilla.md)**: no build step
- **[Vue 3](./guides/vue.md)**: Vite, IIFE bundle
- **[React](./guides/react.md)**: Vite, IIFE bundle
- **[Svelte](./guides/svelte.md)**: Vite, IIFE bundle
- **[Workspace Pulse](./examples/workspace-pulse/)**: an `apiVersion: 3` reference panel exercising `commands`, `model.read`, `usage.read`, `chat.draft`, bounded read-only `delegate.run`, a zero-dependency dual-channel Node companion (`backend.cjs` speaking stdio JSON-RPC + `--mcp` MCP server), and Vitest unit tests against `@kleron/widget-testing`.
- **[Card Status](./examples/card-status/)**: an `apiVersion: 2` panel that counts the board's cards per status, lists one status's cards, pins a card to chat on click and redraws when the board changes. Copy the folder to a project's `.kleron/widgets/card-status/` (`npm run test-project` does this for `~/kleron-test-project`).

---

## Permissions

Permissions are optional. Declared permissions are granted when the widget is enabled. Unknown keys are rejected. `network` must be an array of strings, `model.read` an array of built-in type ids, `delegate.run` an object `{ maxTier?, readOnly? }`, and every other key a boolean.

A custom widget doesn't run until the user approves it. Turning it on in **Settings → Widgets** (or finishing one-click install) shows a **risk-tiered consent screen** grouping grants into four tiers:

1. **Read & UI:** `model.read`, `usage.read`, `settings.read`, `chat.draft`, `contextCards`
2. **Network & Storage:** `network`, `fs.widget`, `shell.openExternal`
3. **AI / Spend:** `delegate.run` (shows the exact `maxTier` ceiling and read-only guarantee)
4. **Local Process:** `backend.process` (distinct high-visibility warning naming the exact `entry`, `runtime`, `env` allowlist, and whether `mcp` is enabled)

If a later version of `manifest.json` asks for more — a new `network` host, a new model type, a higher `delegate.run.maxTier`, a changed `backend.entry` / `runtime` / `mcp`, or a new flag — the widget is turned off and marked **Needs re-approval** until the user reviews the change. Asking for less applies without a prompt.

### `network`

Host names the widget may reach. It may `fetch` and load images over `https://`, and open WebSockets over `wss://`, for those hosts only.

```json
{ "network": ["api.github.com", "api.open-meteo.com"] }
```

### `fs.widget`

`true` grants `kleron.fs.read`, `kleron.fs.write`, and `kleron.fs.list`, confined to `~/.kleron/widgets/<id>/data/`, at most 5 MB per file.

### `settings.read`

`true` grants `kleron.settings.get` for the keys listed under [Privileged calls](#privileged-calls).

### `shell.openExternal`

`true` grants `kleron.openExternal(url)` and `action.type: "shell-open"`. `http:` and `https:` only.

### `contextCards`

Granted by default. Set `false` to opt out of `kleron.createContextCard` and `kleron.select`.

### `model.read`

Version 2 only. A list of the built-in types the widget reads: `"kleron.card"` (the board's cards), `"kleron.doc"` (the wiki's docs), or both. It grants `kleron.model.types`, `query`, `get`, `subscribe` and `select` on those types. Any other id fails validation, and a `model.write` key is rejected as unknown.

```json
{ "model.read": ["kleron.card"] }
```

The consent screen lists each type on its own line ("Can read your kanban cards", "Can read your wiki docs"). Adding a type asks for approval again.

### `usage.read`

Version 3 only. `true` grants `kleron.usage.get` and `kleron.usage.getAll` for reading normalized provider quota windows and credits.

### `chat.draft`

Version 3 only. `true` grants `kleron.chat.draft` to open/focus chat and prefill a prompt + optional context cards for the user to review and send.

### `delegate.run`

Version 3 only. `{ "maxTier": "local" | "cheap" | "standard", "readOnly": true }`. `maxTier` defaults to `"cheap"` (`"strong"` is rejected); `readOnly: false` is rejected in v3.0. Effective tier is clamped by the global `widgets.delegateMaxTier` setting.

### `backend.process`

Version 3 only. `true` is required whenever `manifest.backend` is present (and rejected if `manifest.backend` is absent). Subject to the global `widgets.allowBackends` kill switch.

### Content Security Policy

Every response from the widget origin sends a Content Security Policy:

- `default-src 'self'`
- `script-src 'self'`: no CDN scripts, and no inline `<script>` blocks. Put code in files in the widget folder.
- `style-src 'self' 'unsafe-inline'`: inline styles and `<style>` blocks are fine.
- `img-src 'self' data:` plus `https://<host>` for each host in `permissions.network`
- `connect-src 'self'` plus `https://<host>` and `wss://<host>` for each network host
- `font-src 'self' data:`
- `form-action 'none'`: JS `<form>` `submit` handlers with `event.preventDefault()` work, while browser form navigation/submission is blocked.

A host in `permissions.network` does not allow a script from that host. Bundle dependencies into the widget folder.

---

## Badge & Rule Expressions

A badge overlays the bound value on the icon. `hideWhenZero: true` hides it when the value is `0`.

```ts
interface WidgetBadgeConfig {
  bind: string
  hideWhenZero?: boolean
  color?: {
    default: string
    rules?: { when: string; color: string }[]
  }
}
```

`when` is `<dataKey> <op> <number>`. `dataKey` is letters, digits, and underscores, and it can be any key in the widget's data, not only `bind`. The operator is one of `>`, `<`, `>=`, `<=`, `==`, `!=`. Both sides are converted with `Number()`. A non-numeric value fails that rule.

Colors are `red`, `blue`, `green`, `yellow`, `orange`, `neutral`, and `primary`. Any other name renders as `neutral`.

The **first** matching rule wins, so put the narrowest rule first. Otherwise `default` applies. Rules are matched without `eval()`.

The `badge` object, with the narrowest rule first:

```json
{
  "bind": "errorCount",
  "hideWhenZero": true,
  "color": {
    "default": "green",
    "rules": [
      { "when": "errorCount > 10", "color": "red" },
      { "when": "errorCount > 0", "color": "orange" }
    ]
  }
}
```

Here a count above 10 is red, a count above 0 is orange, and everything else is green.

---

## Settings Integration

**Settings → Widgets** lists built-in and custom widgets alongside global v3 controls:

- **Allow widget companion backends** (`widgets.allowBackends`, default `true`): global kill switch; turning it off immediately stops all running companion processes and withdraws companion MCP servers (per-widget consent is still required when on).
- **Widget delegate max tier** (`widgets.delegateMaxTier`, `'local' | 'cheap' | 'standard'`, default `'cheap'`): global ceiling applied to every widget's `kleron.delegate.run` calls.
- **Widget dev mode** (`widgets.devMode`, default `false`): enables live dev links (watched `dist/` + Vite HMR), unified UI + backend log capture, and `kleron_widget_reload` / `kleron_widget_logs`.
- **Install Widget…**: launches the one-click installer (local folder, `.zip`, or git URL).
- Each widget row offers an enable/disable toggle, **Restart backend** (for v3 companions), **Source** (`url` when `http:` or `https:`), backend/MCP status badges, and **Failed to load** diagnostics.
- **Skipped** lists rejected folders with the exact validation error.
- **Reload** scans `~/.kleron/widgets/` again (same as **Widgets: Reload Custom Widgets**).

---

## Lifecycle Reference

```
DISCOVERY
  app launch, Settings → Widgets → Reload,
  or "Widgets: Reload Custom Widgets"
  ↓
each folder in ~/.kleron/widgets/<id>/
  ├─ invalid manifest → Skipped, with the exact error
  └─ valid and enabled → start immediately

START
  hidden iframe at kleron-widget://<id>/
  ├─ index.html served as-is, or entry wrapped (SDK, then the script)
  ├─ SDK connects → host sends the current theme → kleron.onTheme
  ├─ refresh.interval / refresh.onFocus → host:refresh → kleron.onRefresh
  └─ no SDK connection within 15 seconds → failed
     Settings → Widgets, the panel, and a toast say why

WHILE ENABLED
  keeps running in the background, so badges stay live
  the panel and the flyout show that same iframe
  rich trigger → open the flyout
  rich trigger, panel already open → bring the panel forward
  thin trigger → run action
  theme or color-mode change → host sends the theme again

TURNED OFF
  iframe, timers, and listeners stop
TURNED ON
  starts fresh
```

---

## Troubleshooting

### Widget doesn't appear after install

- The folder name must equal `id`, and `id` must match `^[a-z][a-z0-9-]*$` (no dots). `clock`, `todo`, and `pokemon` are reserved.
- `apiVersion` must be the number `1`, `2`, or `3`. `name`, `author`, `type`, and `icon` are required. A gadget needs a `trigger` object.
- Open **Settings → Widgets → Skipped**. The row is the validation error. The same text is logged in the DevTools console with a `[widgets]` prefix.
- Run **Reload** or **Widgets: Reload Custom Widgets**. Discovery also runs at the next launch.

### Failed to load / never connected

If the SDK does not connect within 15 seconds, the widget is marked failed. Settings → Widgets, the widget's panel, and a toast explain why. The usual message is that `index.html` never loaded `<script src="/__kleron.js"></script>` in `<head>`.

Turn on [widget dev mode](#dev-mode-and-the-dev-loop) and read the widget's log with `kleron_widget_logs`, or open DevTools and pick the `kleron-widget://<id>` frame in the console's context menu to see the widget's own errors.

### Badge or label not updating

- The `bind` string must match a key you pass to `kleron.setData`, including case.
- Call `kleron.setData` at startup with placeholder values. A listener on `kleron.onRefresh` alone does not run until the first refresh.
- A `setData` payload over about 64K characters is dropped.

### `fetch()` fails

- Add the API's host name to `permissions.network` (`"api.example.com"`, not a URL).
- `connect-src` allows `https://` and `wss://` for that host only. Other hosts, and `http://`, are blocked.
- The request is still a browser request from `kleron-widget://<id>`, so the server has to allow that origin.

### Script blocked by CSP

- Inline `<script>` blocks are blocked. Put the code in a file in the widget folder.
- CDN and other remote scripts are blocked, including hosts listed in `permissions.network`. Bundle the dependency and load it from the widget origin.
- `<style>` blocks and inline `style` attributes are allowed.

### The bundle doesn't run

- The wrapped entry (`index.js` or `entry`) is a classic script: one IIFE file, no `import` and no `require`.
- An `index.html` may use `<script type="module" src="/app.js">` and import other files in the folder. Load `/__kleron.js` before that module.
- A symlink inside the folder that points outside it is refused. Symlink the widget folder itself if the files live elsewhere.
- Check the `kleron-widget://<id>` frame in DevTools, or `kleron_widget_logs` in dev mode, for the syntax or runtime error.

### Widget shows but data never loads

Call `kleron.setData` at startup with placeholder values, then again when the fetch finishes. `kleron.onRefresh` does not fire until the first interval or focus refresh.
