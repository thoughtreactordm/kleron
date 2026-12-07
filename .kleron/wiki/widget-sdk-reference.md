---
title: Widget SDK reference (apiVersion 2)
created: '2026-12-06T00:00:00.000Z'
updated: '2026-12-06T00:00:00.000Z'
---
# Widget SDK reference (apiVersion 2)

Everything an agent needs to build a working Kleron widget: the files, the manifest, the `kleron` API, the UI kit, the dev loop and the mock host for tests. Read this before writing widget code, and use only the members listed here: there is no other API.

Related: [[spec-widget-sdk-inspectors]] (the design), `docs/widgets/README.md` (the long guide), `packages/widget-testing/kleron-widget.d.ts` (the types, the source of truth).

## 1. What a widget is

A folder of static files that Kleron loads into a sandboxed iframe at `kleron-widget://<id>/`. It can show as a bottom-bar gadget (`thin`: a trigger, `rich`: a trigger and a flyout), as a Dockview panel, or both. It talks to Kleron only through `window.kleron`.

- Custom widgets live in `~/.kleron/widgets/<id>/`. The folder name must equal the manifest `id`.
- A custom widget doesn't run until the user approves its permissions in **Settings → Widgets**. A manifest that later asks for more is turned off until approved again. You can't approve for the user: ask them.
- **Settings → Widgets → Reload custom widgets** (or the palette's *Widgets: Reload Custom Widgets*) picks up a new folder.

## 2. Files

```
~/.kleron/widgets/<id>/
  manifest.json    required
  index.html       optional: your own entry document
  app.js           your code (any name; no inline <script>, the CSP blocks it)
  ...              any other assets, served from the same origin
```

With no `index.html`, Kleron wraps `entry` (default `index.js`) in a page that loads the SDK and the UI kit. With your own `index.html`, put these first in `<head>`:

```html
<script src="/__kleron.js"></script>
<link rel="stylesheet" href="/__kleron.css" />
```

Kleron serves three files on every widget origin:

| Path | What |
|---|---|
| `/__kleron.js` | The SDK. Must load before your code. |
| `/__kleron.css` | The UI kit (section 6). |
| `/__kleron.d.ts` | The SDK's TypeScript types. Save it next to TS sources and add `/// <reference path="./kleron-widget.d.ts" />`. |

The CSP allows scripts, styles, fonts and images from the widget's own origin only (`'unsafe-inline'` styles are allowed, inline scripts are not). `fetch` reaches only the hosts in `permissions.network`. Bundle every dependency; CDN scripts are blocked.

## 3. Manifest

```json
{
  "apiVersion": 2,
  "id": "product-board",
  "name": "Product Board",
  "author": "you",
  "type": "rich",
  "icon": "i-lucide-package",
  "surfaces": ["panel"],
  "panel": { "title": "Products", "defaultSlot": "right", "singleton": true },
  "permissions": { "model.read": ["product"], "model.write": ["product"] }
}
```

| Field | Rules |
|---|---|
| `apiVersion` | `2` for new widgets. Required. |
| `id` | `^[a-z][a-z0-9-]*$`, equals the folder name. `clock`, `todo`, `pokemon` are reserved. |
| `name`, `author` | Required, non-empty. |
| `type` | `thin` (trigger only) or `rich` (trigger and flyout). Required even for a panel-only widget. |
| `icon` | An Iconify name, e.g. `i-lucide-package`. Required. |
| `entry` | Relative path, default `index.js`. Ignored when `index.html` exists. |
| `surfaces` | `["gadget"]`, `["panel"]` or both. Default: `["gadget"]`, or both when `panel` is set. |
| `panel` | `{ title?, defaultSlot?: "left"\|"right"\|"bottom", minWidth?, minHeight?, singleton? }`. `singleton: false` lets the user open several, each with its own params. |
| `trigger` | Required for a gadget, `{}` at least: `{ label?, badge?, tooltip?, pulse? }`, reading `setData` keys through `{ "bind": "key" }`. A panel-only widget omits it. |
| `action` | Thin only: `{ "type": "bridge-command", "command": "x" }` (reaches `onCommand`) or `{ "type": "shell-open", "url": "https://…" }`. |
| `menu` | Trigger right-click: `[{ "label": "Refresh", "command": "refresh" }, { "separator": true }]`. |
| `refresh` | `{ "interval": 60000, "onFocus": true }` (interval ≥ 1000 ms) drives `onRefresh`. |
| `flyout` | Rich only: `{ "width": 280, "height"?: number }`. |
| `permissions` | Section 5. Unknown keys fail validation. |

## 4. The `kleron` API

Every `on*` returns a function that removes the listener. Promises reject with an `Error` whose message is `denied`, `not found`, `too large`, `write failed`, `error` or `timeout` (30 s).

| Member | What it does |
|---|---|
| `kleron.widgetId` | The manifest id. |
| `kleron.apiVersion` | `2`. |
| `kleron.theme` / `onTheme(cb)` | `{ colorMode, vars }`. `onTheme` replays the current theme. The SDK already writes `vars` onto `<html>`. |
| `kleron.setData(obj)` | Merge data the trigger binds read (badge, label, tooltip, pulse). |
| `kleron.createContextCard({ title, summary, content, metadata? })` | Pin a card into chat. |
| `kleron.onRefresh(cb)` | `refresh.interval` ticks and window focus. |
| `kleron.onCommand(command, cb)` | A manifest `action` or `menu` command. |
| `kleron.fs.read(path)` / `write(path, text)` / `list(path?)` | Files in the widget's own data folder (`fs.widget`). 5 MB per file, `list` caps at 1000 entries and sets `.truncated`. |
| `kleron.settings.get(key)` | `settings.read`: `appearance.colorMode`, `theme.name`, `theme.darkSurface`, `editor.fontSize`, `editor.fontFamily`, `editor.tabSize`, `editor.formatOnSave`. |
| `kleron.openExternal(url)` | `shell.openExternal`, http(s) only. |
| `kleron.request(name, args)` | The generic call behind all of the above. |
| `kleron.log(...args)` | Writes to the widget's dev log (section 7). A no-op outside dev mode. |
| `kleron.space` / `onSpace(cb)` | `{ id, name }` of the project shown, or `null`. Never a path. `onSpace` replays. |
| `kleron.panel.id` / `panel.params` / `panel.onParams(cb)` | The panel showing this frame and its params. `onParams` replays. |
| `kleron.model.types()` | `{ declared, types }`: only the types the widget may read or write, each with its JSON Schema, `titleField`, `relations` and `writable`. |
| `kleron.model.query({ typeId, filter?, search?, sort?, limit?, cursor? })` | `{ records, nextCursor, total? }`. `limit` defaults to 50, max 200. `filter`: field → value (array fields match an item; an array value matches any of its items). |
| `kleron.model.get({ typeId, recordId })` | The record, or `null`. |
| `kleron.model.write(ref, patch, { unset?, create? })` | Resolves `{ ok: true, written, record }` or `{ ok: false, error, issues? }`: check `ok`, it doesn't reject on a schema failure. Kleron validates against the type's schema before writing. |
| `kleron.model.subscribe(typeId, cb)` | `cb(changes)` on every change to the type, from the widget, the inspector, an agent or a file edit. `changes[i].recordIds` empty means re-read everything. |
| `kleron.select(ref)` | Show the record in Kleron's selection and chat context. Resolves `{ record, type }`. |

A record is `{ ref: { typeId, recordId, spaceId }, title, data, issues? }`. Pass `record.ref` straight back to `get`, `write` and `select`.

## 5. Permissions

| Key | Grants |
|---|---|
| `network: ["api.example.com"]` | `fetch` / images over https and wss to those hosts. |
| `fs.widget: true` | `kleron.fs.*`. |
| `settings.read: true` | `kleron.settings.get`. |
| `shell.openExternal: true` | `kleron.openExternal`, `action.type: "shell-open"`. |
| `contextCards: false` | Opts out of `createContextCard` and `select` (granted by default). |
| `model.read: ["typeId"]` | `model.types/query/get/subscribe` and `select` on those types. |
| `model.write: ["typeId"]` | `model.write` on those types. Reading is a separate grant: list the type in both. |

Type ids come from the project's `.kleron/model.json`. List them with `kleron_model_types`, and look at records with `kleron_model_query`. Ask for the least you need: every key shows on the user's consent screen.

## 6. UI kit (`/__kleron.css`)

Use these classes for controls instead of writing CSS: they match Kleron's own Nuxt UI controls and follow the theme and light/dark mode by themselves. The kit is in `@layer kleron`, so your own CSS always wins. For layout specific to your widget, write CSS with the theme variables (`var(--ui-bg)`, `var(--ui-bg-elevated)`, `var(--ui-text)`, `var(--ui-text-muted)`, `var(--ui-border)`, `var(--ui-primary)`, `var(--ui-error)`, `var(--radius-md)`, `var(--text-xs)`, `var(--font-sans)` ...). Never hard-code colours.

| Component | Classes |
|---|---|
| Button | `k-btn` + variant `k-outline`, `k-soft`, `k-subtle`, `k-ghost`, `k-link` (solid by default) + colour `k-secondary`, `k-success`, `k-info`, `k-warning`, `k-error`, `k-neutral` (primary by default) + size `k-xs`, `k-lg`, `k-square` (icon only). `disabled` or `aria-disabled="true"` dims it. |
| Badge | `k-badge` + the same variants and colours, sizes `k-sm`, `k-lg`. |
| Fields | `k-input`, `k-select`, `k-textarea` (+ `k-xs`), `k-checkbox`. Wrap a label and control in `k-field` with `k-label`, and a `k-field-help` or `k-field-error` line. `aria-invalid="true"` shows the error ring. |
| Table | `<div class="k-table-wrap"><table class="k-table">`. `k-compact` tightens rows, `k-table-hover` highlights rows on hover, `tr[aria-selected="true"]` marks the selected row, `td.k-table-empty` is a "nothing here" row. |
| Empty state | `k-empty` (+ `k-outline` for a border) holding `k-empty-icon`, `k-empty-title`, `k-empty-description`, `k-empty-actions`. |
| Layout | `k-card` with `k-card-header`, `k-card-body`, `k-card-footer`; `k-stack` (column), `k-row` (row); `k-separator`; text `k-muted`, `k-dimmed`, `k-highlighted`. |

```html
<div class="k-empty">
  <span class="k-empty-icon">∅</span>
  <p class="k-empty-title">No products</p>
  <p class="k-empty-description">Add one to see it here.</p>
  <div class="k-empty-actions"><button class="k-btn k-xs">Add product</button></div>
</div>
```

## 7. Dev loop: reload and logs

Ask the user to turn on **Settings → Widgets → Widget dev mode** (or the palette's *Widgets: Toggle Widget Dev Mode*). While it is on:

- Kleron records each custom widget's console output, uncaught errors and unhandled rejections, including a syntax error that stops the bundle loading. `console.log` objects are printed as JSON.
- `kleron.log(...)` writes to that log.
- Agents get two tools:
  - **`kleron_widget_reload({ id })`**: reloads the widget after you edit its files and reports what it logged in its first 1.5 s. A changed `manifest.json` is re-read first. It tells you when the manifest failed validation or the user has to approve new permissions.
  - **`kleron_widget_logs({ id, level?, limit?, clear? })`**: the log, oldest first. `level: "error"` for errors only, `"warning"` for warnings and errors. `clear: true` empties it after reading.

The loop: edit → `kleron_widget_reload` → read the errors → fix → reload, until it reports nothing unexpected. Then look at the widget yourself if you can, or ask the user to.

## 8. Testing widget logic: `@kleron/widget-testing`

`packages/widget-testing` in the Kleron repo is a mock host. `createMockHost(options)` returns a `kleron` with the same members and the same permission errors as the real SDK, backed by in-memory records, files and settings. Keep logic in modules that read `kleron` and test them with vitest:

```ts
import { createMockHost } from '@kleron/widget-testing'
import { restock } from '../src/products'

it('restocks a product', async () => {
  const host = createMockHost({
    permissions: { 'model.read': ['product'], 'model.write': ['product'] },
    model: {
      types: [{ id: 'product', titleField: 'name' }],
      records: { product: [{ id: 'board', name: 'Board', stock: 0 }] }
    }
  })
  host.install() // sets globalThis.kleron
  await restock({ typeId: 'product', recordId: 'board' })
  expect(host.records('product')[0].stock).toBe(1)
})
```

Options: `apiVersion`, `permissions`, `model: { types, records }` (a type takes `idField`, `titleField`, `writable`, `schema`, `validate(record) → issues`), `files`, `settings`, `space`, `panel`, `theme`, `devMode`. The host records what the widget did (`data`, `contextCards`, `selections`, `openedUrls`, `calls`, `logs`, `files`, `subscriptions`) and drives the host side (`refresh()`, `command(name)`, `setTheme`, `setSpace`, `setParams`, `putRecord`, `deleteRecord`, `emitModelChange`). `await host.flush()` waits for pending calls.

## 9. A worked example

`docs/widgets/examples/product-records/` is an apiVersion 2 panel that lists, restocks and pins `product` records with the UI kit. To try it: copy it to `~/.kleron/widgets/product-records/`, open a project whose `.kleron/model.json` declares `product` (the fixture `src/main/services/projectModel/__fixtures__/web-app/` does), approve it in Settings → Widgets, and open *Open Products Widget* from the palette.

## 10. Checklist

- `manifest.json` has `"apiVersion": 2`, the id equals the folder, `type` and `icon` are set.
- `index.html` loads `/__kleron.js` then `/__kleron.css` in `<head>`; code is in its own file.
- Only members from section 4; each privileged call has its permission.
- Controls use the kit classes; other CSS uses theme variables, no hex colours.
- `model.write` results are checked for `ok`; listeners are removed when no longer needed.
- `kleron_widget_reload` reports no errors, and `kleron_widget_logs({ id, level: "error" })` is empty.
