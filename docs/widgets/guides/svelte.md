# Building a Widget with Svelte

Svelte widgets ship as a folder `~/.kleron/widgets/<id>/` containing `manifest.json` and a JavaScript bundle. Vite and the Svelte plugin compile the component and its CSS into that bundle. The widget runs in a sandboxed iframe at `kleron-widget://<id>/`. The SDK is `window.kleron`.

The weather component below uses Svelte 5 runes. `npm create vite@latest -- --template svelte` provides that compiler.

---

## Project Setup

```bash
npm create vite@latest my-svelte-widget -- --template svelte
cd my-svelte-widget
npm install
```

### `vite.config.js`

This config builds the single-file shape: one IIFE, loaded as a classic script. `emitCss: false` injects component `<style>` into the bundle. The host wrapper only loads `index.js`, so a separate CSS file would never be applied.

```js
import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

export default defineConfig({
  plugins: [
    svelte({ emitCss: false }),
  ],
  build: {
    lib: {
      entry: 'src/main.js',
      name: 'Widget',
      formats: ['iife'],
      fileName: () => 'index.js',
    },
  },
})
```

`npm run build` writes `dist/index.js`. The IIFE must not contain `import` or `require`.

---

## Example: Weather Widget (rich)

A rich widget fetches current weather from Open-Meteo and renders it in a flyout. Clicking the trigger opens the flyout. If that widget's panel is already open, the click brings the panel forward instead. The folder name must equal `id` (`~/.kleron/widgets/weather/`).

`id` matches `^[a-z][a-z0-9-]*$`: a lowercase letter, then lowercase letters, digits, or hyphens. `clock`, `todo`, and `pokemon` are reserved. `apiVersion` must be `1`.

### `manifest.json`

```json
{
  "apiVersion": 1,
  "id": "weather",
  "name": "Weather",
  "author": "Your Name",
  "type": "rich",
  "icon": "i-lucide-cloud-sun",
  "trigger": {
    "label": { "bind": "temp" },
    "tooltip": { "bind": "condition" }
  },
  "flyout": { "width": 280 },
  "refresh": { "interval": 600000, "onFocus": true },
  "permissions": {
    "network": ["api.open-meteo.com"]
  }
}
```

`refresh.interval` is milliseconds, at least 1000. The host posts `host:refresh` on that schedule. `"onFocus": true` also posts it when the Kleron window regains focus. Both reach `kleron.onRefresh`. With no `height`, the flyout sizes to its content, up to 400px. Width defaults to 280 when omitted. `network` lists host names the widget may fetch.

### `src/App.svelte`

```svelte
<script>
  import { onMount, onDestroy } from 'svelte'

  const kleron = window.kleron

  let temp = $state('—')
  let condition = $state('Loading…')
  let humidity = $state('—')
  let windspeed = $state('—')
  let icon = $state('🌤')
  let error = $state(null)
  let offRefresh = () => {}

  const CONDITIONS = {
    0: ['Clear sky', '☀️'],
    1: ['Mainly clear', '🌤'],
    2: ['Partly cloudy', '⛅'],
    3: ['Overcast', '☁️'],
    45: ['Foggy', '🌫'],
    61: ['Light rain', '🌦'],
    63: ['Rain', '🌧'],
    65: ['Heavy rain', '⛈'],
    71: ['Light snow', '🌨'],
    80: ['Showers', '🌦'],
    95: ['Thunderstorm', '⛈'],
  }

  async function fetchWeather() {
    const lat = 37.54
    const lon = -77.43
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code&temperature_unit=fahrenheit&wind_speed_unit=mph`

    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    const c = data.current
    const [desc, emoji] = CONDITIONS[c.weather_code] ?? ['Unknown', '❓']

    temp = `${Math.round(c.temperature_2m)}°F`
    condition = desc
    humidity = `${c.relative_humidity_2m}%`
    windspeed = `${c.wind_speed_10m} mph`
    icon = emoji
    error = null

    kleron.setData({ temp, condition })
  }

  onMount(() => {
    kleron.setData({ temp: '…', condition: 'Loading weather' })
    fetchWeather().catch((err) => {
      error = err.message
      kleron.setData({ temp: 'ERR', condition: 'Weather unavailable' })
    })
    offRefresh = kleron.onRefresh(() => {
      fetchWeather().catch((err) => {
        error = err.message
      })
    })
  })

  onDestroy(() => {
    offRefresh()
  })
</script>

<div class="flyout">
  {#if error}
    <p class="error">⚠ {error}</p>
  {:else}
    <div class="main">
      <span class="icon">{icon}</span>
      <div>
        <div class="temp">{temp}</div>
        <div class="cond">{condition}</div>
      </div>
    </div>
    <div class="details">
      <div class="detail">
        <span class="label">Humidity</span>
        <span>{humidity}</span>
      </div>
      <div class="detail">
        <span class="label">Wind</span>
        <span>{windspeed}</span>
      </div>
    </div>
  {/if}
</div>

<style>
  .flyout {
    padding: 14px;
    font-family: var(--font-sans);
    font-size: var(--text-sm);
    color: var(--ui-text);
  }
  .main {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 12px;
  }
  .icon { font-size: 36px; }
  .temp { font-size: 28px; font-weight: 700; color: var(--ui-primary); }
  .cond { color: var(--ui-text-muted); font-size: var(--text-xs); }
  .details {
    display: flex;
    flex-direction: column;
    gap: 6px;
    background: var(--ui-bg);
    border-radius: var(--radius-md);
  }
  .detail {
    display: flex;
    justify-content: space-between;
    padding: 4px 0;
    border-top: 1px solid var(--ui-border);
  }
  .label { color: var(--ui-text-dimmed); }
  .error { color: var(--ui-error); }
</style>
```

`onRefresh` returns an unsubscribe function. `onDestroy` calls it. Coordinates are fixed in the widget.

### `src/main.js`

The host wrapper's `<body>` has no mount element, so the bundle creates its own.

```js
import { mount } from 'svelte'
import App from './App.svelte'

const target = document.createElement('div')
document.body.appendChild(target)
mount(App, { target })
```

---

## Example: Stock Ticker (thin widget)

A thin widget polls a price and shows it on the trigger. It does not mount a component. Install it in `~/.kleron/widgets/ticker/`.

### `manifest.json`

```json
{
  "apiVersion": 1,
  "id": "ticker",
  "name": "BTC Ticker",
  "author": "Your Name",
  "type": "thin",
  "icon": "i-lucide-trending-up",
  "trigger": {
    "label": { "bind": "price" },
    "badge": {
      "bind": "change",
      "color": {
        "default": "green",
        "rules": [
          { "when": "change < 0", "color": "red" }
        ]
      }
    },
    "tooltip": { "bind": "summary" }
  },
  "refresh": { "interval": 30000 },
  "permissions": {
    "network": ["api.coinbase.com"]
  }
}
```

A badge `when` expression is `<dataKey> <op> <number>`, with `op` one of `>` `<` `>=` `<=` `==` `!=`. Both sides pass through `Number()`. The first matching rule wins; otherwise `default` is used. Colors are `red`, `blue`, `green`, `yellow`, `orange`, `neutral`, and `primary`.

### `src/main.js` (thin — no Svelte component needed)

Use this file as the Vite entry instead of the weather `main.js`.

```js
import { writable, derived, get } from 'svelte/store'

const kleron = window.kleron

const price = writable(null)
const prevPrice = writable(null)

const change = derived([price, prevPrice], ([$p, $pp]) =>
  $p !== null && $pp !== null ? $p - $pp : 0
)

async function fetchPrice() {
  const res = await fetch('https://api.coinbase.com/v2/prices/BTC-USD/spot')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = await res.json()
  return parseFloat(data.data.amount)
}

async function refresh() {
  try {
    const current = await fetchPrice()
    prevPrice.set(get(price))
    price.set(current)
    const delta = get(change)

    kleron.setData({
      price: `$${current.toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
      change: delta,
      summary: `BTC/USD  ${delta >= 0 ? '▲' : '▼'} $${Math.abs(delta).toFixed(2)} from last check`,
    })
  } catch {
    kleron.setData({ price: 'ERR', change: 0, summary: 'Failed to fetch price' })
  }
}

kleron.setData({ price: '…', change: 0, summary: 'Loading BTC price' })
refresh()
kleron.onRefresh(refresh)
```

Svelte stores work without a component tree. This ticker only pushes trigger data. `onRefresh` returns an unsubscribe function; the weather example calls it from `onDestroy`. Here the listener stays until the widget is turned off.

---

## Important Notes for Svelte Widgets

### `window.kleron`

Read `window.kleron` once at module scope, in a `.js` entry or at the top of a component `<script>`. It is injected by `/__kleron.js` before the entry script runs.

`kleron.setData(obj)` merges a plain JSON object into the widget's data. Trigger `bind` keys read from that object. `kleron.onRefresh(cb)`, `kleron.onCommand(command, cb)`, and `kleron.onTheme(cb)` each return an unsubscribe function. Call that function from `onDestroy`. Any number of listeners may be registered; a listener that throws does not stop the others. `onTheme` runs immediately if a theme has already arrived.

`kleron.onCommand` runs when a thin widget's `action` is `{ "type": "bridge-command", "command" }`, and when a `menu` item with that `command` is chosen. `action` is rejected on rich widgets. A menu item may set `"confirm": true`.

```svelte
<script>
  import { onMount, onDestroy } from 'svelte'

  const kleron = window.kleron
  let offRefresh = () => {}

  onMount(() => {
    offRefresh = kleron.onRefresh(refresh)
  })

  onDestroy(() => {
    offRefresh()
  })
</script>
```

Promise-returning calls are checked against `permissions`:

- `kleron.fs.read(path)`, `kleron.fs.write(path, text)`, `kleron.fs.list(path)` when `fs.widget` is `true`. Paths stay inside `~/.kleron/widgets/<id>/data/`, and each file is at most 5 MB.
- `kleron.settings.get(key)` when `settings.read` is `true`. Keys: `appearance.colorMode`, `theme.name`, `theme.darkSurface`, `editor.fontSize`, `editor.fontFamily`, `editor.tabSize`, `editor.formatOnSave`.
- `kleron.openExternal(url)` when `shell.openExternal` is `true`. http(s) only.
- `kleron.request(name, args)` is the generic form of those calls.

Rejections are an `Error` whose message is `denied`, `not found`, `too large`, `write failed`, `error`, or `timeout` (no answer within 30 seconds).

An enabled widget starts at launch or reload and keeps running, so badges stay live before the flyout opens. Turning it off in Settings → Widgets destroys the iframe.

### Shipping the document

Two layouts work. Use one of them.

**`index.js` only (the examples above).** Omit `index.html`. Kleron wraps the `entry` (default `index.js`) in a small page: `/__kleron.js` first, then the bundle as a classic `<script>`. The wrapper `<body>` has no mount element and already uses Kleron's font, text size, and text color. The bundle creates its mount node. `entry`, if you set it, is a relative path inside the folder: no `..`, no absolute path.

**Your own `index.html`.** If the folder contains `index.html`, that file is the document and is served as-is. Load the SDK in `<head>` before any widget code. You may then mount into an element and load a module, plus any other file in the folder:

```html
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <script src="/__kleron.js"></script>
    <link rel="stylesheet" href="/style.css">
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/app.js"></script>
  </body>
</html>
```

Same-origin imports from `/app.js` are allowed. This shape is a normal Vite app build, not `build.lib`, and it can link the extracted stylesheet instead of using `emitCss: false`. Copy the whole build output into the widget folder. A Vite project `index.html` belongs here only after you add `/__kleron.js`; do not copy it next to an IIFE `index.js`.

Every response sends a Content Security Policy of `script-src 'self'`. Scripts must be files in the widget folder. CDN scripts and inline `<script>` blocks are refused. Inline styles and `<style>` are allowed (`style-src 'self' 'unsafe-inline'`), which is how injected component CSS is applied. If `/__kleron.js` never runs, the widget is marked failed after 15 seconds. Settings → Widgets, the widget's panel, and a toast report why.

### Creating a mount target

```js
import { mount } from 'svelte'
import App from './App.svelte'

const target = document.createElement('div')
document.body.appendChild(target)
mount(App, { target })
```

### Svelte 5 (Runes)

The weather component uses `$state`. Mount it with `mount` from `svelte`, as in `src/main.js`. A Svelte 4 component keeps reactive `let` bindings and is constructed with `new App({ target })`.

### Theming

Leave the page background unset. The iframe is transparent, so the flyout surface shows through. The weather `<style>` uses the variables the host writes onto `<html>`:

- `var(--ui-text)`, `var(--ui-text-muted)`, `var(--ui-text-dimmed)`
- `var(--ui-bg)` on a nested region
- `var(--ui-border)`, `var(--ui-primary)`, `var(--ui-error)`
- `var(--radius-md)`, `var(--font-sans)`

Kleron supports light and dark. The SDK sets `color-scheme` and a `light` or `dark` class on `<html>`, and updates the variables when the theme changes.

For canvas or charts:

```js
const offTheme = kleron.onTheme(({ colorMode, vars }) => {
  const primary = vars['--ui-primary']
  // colorMode is 'light' or 'dark'
})
```

Call `offTheme()` from `onDestroy`. Read `kleron.theme.vars` after the first theme arrives (`kleron.theme` is `null` until then). The widget origin is separate from Kleron's, so reading the parent document's CSS throws.

### Debugging

Open DevTools and choose the `kleron-widget://<id>` frame from the console's context menu.

---

## Build & Install

```bash
npm run build
mkdir -p ~/.kleron/widgets/weather
cp dist/index.js ~/.kleron/widgets/weather/
cp manifest.json ~/.kleron/widgets/weather/
```

The directory name is the manifest `id`. Put `manifest.json` at the project root before copying. The ticker widget uses `~/.kleron/widgets/ticker/` the same way.

Reload from **Settings → Widgets → Reload**, or run **Widgets: Reload Custom Widgets** from the command palette (it can be bound as a shortcut). Discovery also runs at startup. A folder that fails validation is listed under **Skipped** with the error; any invalid field rejects the whole widget.
