# Building a Widget with Svelte

Svelte widgets compile to tiny, self-contained JavaScript bundles with no runtime overhead — making them ideal for AllUrBase widgets where bundle size and startup speed matter. Use Vite with the Svelte plugin to produce an IIFE bundle.

---

## Project Setup

```bash
npm create vite@latest my-svelte-widget -- --template svelte
cd my-svelte-widget
npm install
```

### `vite.config.js`

```js
import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

export default defineConfig({
  plugins: [svelte()],
  build: {
    lib: {
      entry: 'src/main.js',
      name: 'Widget',
      formats: ['iife'],
      fileName: () => 'index.js',
    },
    // All deps bundled — no externals
  },
})
```

Run `npm run build`. Output: `dist/index.js`.

---

## Example: Weather Widget (rich)

A rich widget that fetches current weather from the Open-Meteo API (no API key required) and renders conditions in a flyout.

### `manifest.json`

```json
{
  "id": "com.example.weather",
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
    "network": ["api.open-meteo.com", "geocoding-api.open-meteo.com"]
  }
}
```

### `src/App.svelte`

```svelte
<script>
  import { onMount } from 'svelte'

  // Access bridge from the iframe's global scope
  const bridge = window.bridge

  let temp = '—'
  let condition = 'Loading…'
  let humidity = '—'
  let windspeed = '—'
  let icon = '🌤'
  let error = null

  // WMO weather code to description/icon mapping (subset)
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
    // Richmond, VA coordinates as a default — ideally this would come from config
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

    bridge.setData({ temp, condition })
  }

  onMount(() => {
    bridge.setData({ temp: '…', condition: 'Loading weather' })
    fetchWeather().catch(err => {
      error = err.message
      bridge.setData({ temp: 'ERR', condition: 'Weather unavailable' })
    })
    bridge.onRefresh(() => {
      fetchWeather().catch(err => { error = err.message })
    })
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
    font-family: sans-serif;
    font-size: 13px;
    color: #e2e8f0;
  }
  .main {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 12px;
  }
  .icon { font-size: 36px; }
  .temp { font-size: 28px; font-weight: 700; }
  .cond { color: #94a3b8; font-size: 12px; }
  .details { display: flex; flex-direction: column; gap: 6px; }
  .detail {
    display: flex;
    justify-content: space-between;
    padding: 4px 0;
    border-top: 1px solid #1e293b;
  }
  .label { color: #64748b; }
  .error { color: #f87171; }
</style>
```

### `src/main.js`

```js
import App from './App.svelte'

// Create mount target — works in any iframe regardless of srcdoc
const target = document.createElement('div')
document.body.appendChild(target)

new App({ target })
```

---

## Example: Stock Ticker (thin widget)

A thin Svelte widget that polls a price feed and shows the latest price with a color indicator. Uses Svelte's reactive stores for clean state management even without a rendered component.

### `manifest.json`

```json
{
  "id": "com.example.ticker",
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

### `src/main.js` (thin — no Svelte component needed)

```js
// For thin widgets, Svelte's store primitives work without mounting a component.
import { writable, derived } from 'svelte/store'

const bridge = window.bridge

const price = writable(null)
const prevPrice = writable(null)

const change = derived([price, prevPrice], ([$p, $pp]) =>
  $p !== null && $pp !== null ? $p - $pp : 0
)

async function fetchPrice() {
  const res = await fetch('https://api.coinbase.com/v2/prices/BTC-USD/spot')
  const data = await res.json()
  return parseFloat(data.data.amount)
}

async function refresh() {
  try {
    const current = await fetchPrice()
    let prev
    price.subscribe(v => { prev = v })()
    prevPrice.set(prev)
    price.set(current)

    let delta
    change.subscribe(v => { delta = v })()

    bridge.setData({
      price: `$${current.toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
      change: delta,
      summary: `BTC/USD  ${delta >= 0 ? '▲' : '▼'} $${Math.abs(delta).toFixed(2)} from last check`
    })
  } catch {
    bridge.setData({ price: 'ERR', change: 0, summary: 'Failed to fetch price' })
  }
}

bridge.setData({ price: '…', change: 0, summary: 'Loading BTC price' })
refresh()
bridge.onRefresh(refresh)
```

> Svelte stores work without a component tree — they're just reactive containers. This is handy for thin widgets that only need to push data to the bridge.

---

## Important Notes for Svelte Widgets

### Accessing the bridge

Access `window.bridge` at module level to avoid repeated lookups:

```js
// In .js entry or top of <script> in .svelte
const bridge = window.bridge
```

In Svelte components, `window` is always available inside `<script>` and lifecycle hooks:

```svelte
<script>
  import { onMount } from 'svelte'
  const bridge = window.bridge

  onMount(() => {
    bridge.onRefresh(refresh)
  })
</script>
```

### Build output requirements

- Format: `iife` — Svelte's output must be wrapped in an IIFE
- All dependencies bundled — no external imports at runtime
- Single `index.js` output file
- No `import` or `require` statements in the compiled bundle

### Creating a mount target

The sandboxed iframe's `srcdoc` generates a minimal HTML document. Always create your own mount target rather than assuming a specific element exists:

```js
// src/main.js — always create the target
import App from './App.svelte'

const target = document.createElement('div')
document.body.style.margin = '0'
document.body.appendChild(target)
new App({ target })
```

### Svelte 5 (Runes)

If you're using Svelte 5 with runes mode, the mount API has changed:

```js
import { mount } from 'svelte'
import App from './App.svelte'

const target = document.createElement('div')
document.body.appendChild(target)
mount(App, { target })
```

---

## Build & Install

```bash
npm run build
mkdir -p ~/.allurbase/widgets/weather
cp dist/index.js ~/.allurbase/widgets/weather/
cp manifest.json ~/.allurbase/widgets/weather/
```

Restart AllUrBase. The widget appears in the bottom bar immediately.
