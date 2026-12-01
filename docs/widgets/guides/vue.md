# Building a Widget with Vue 3

Vue 3 widgets run in a sandboxed iframe at `kleron-widget://<id>/`. The SDK is `window.kleron`. The folder name must equal `manifest.id`. `id` matches `^[a-z][a-z0-9-]*$` (no dots). `apiVersion` must be `1`.

Two shapes work:

- **IIFE.** Omit `index.html`. Kleron wraps `index.js` (or `entry`) as a classic script after loading `/__kleron.js`. Ship one self-contained bundle that includes Vue and contains no `import`.
- **`index.html`.** Load `<script src="/__kleron.js"></script>` in `<head>` before any widget code, then a module script and the rest of the files in the folder. See [index.html shape](#indexhtml-shape).

The project below builds the IIFE shape.

---

## Project Setup

```bash
npm create vite@latest my-vue-widget -- --template vanilla
cd my-vue-widget
npm install vue
npm install -D @vitejs/plugin-vue vite-plugin-css-injected-by-js
```

### `vite.config.js`

```js
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import cssInjectedByJs from 'vite-plugin-css-injected-by-js'

export default defineConfig({
  // Library mode writes component CSS to a separate file, and the host wrapper
  // loads only the script. This plugin moves the CSS into the bundle, which
  // adds it as a <style> at runtime (the widget CSP allows inline styles).
  plugins: [vue(), cssInjectedByJs()],
  // Library mode leaves `process.env.NODE_ENV` in place; the iframe has no `process`.
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    lib: {
      entry: 'src/main.js',
      name: 'Widget',
      formats: ['iife'],
      fileName: () => 'index.js',
    },
    // Vue is bundled into the IIFE (no `external`).
  },
})
```

Run `npm run build`. Output: one file, `dist/index.js`, with Vue and the component styles inside.

---

## Example: CPU / Memory Monitor (rich widget with flyout)

A rich widget. The trigger label shows memory use; the flyout shows detail. `action` is rejected on rich widgets. Clicking the trigger opens the flyout. With no `flyout.height`, the flyout sizes to its content, up to 400px.

`refresh.interval` is milliseconds, at least 1000. `permissions.network` is the fetch allowlist. Call `kleron.setData` at startup so the trigger has a value before the first response.

### `manifest.json`

```json
{
  "apiVersion": 1,
  "id": "sys-monitor",
  "name": "System Monitor",
  "author": "Your Name",
  "type": "rich",
  "icon": "i-lucide-cpu",
  "trigger": {
    "label": { "bind": "memLabel" },
    "tooltip": { "static": "System resources" }
  },
  "flyout": { "width": 300 },
  "refresh": { "interval": 5000 },
  "permissions": {
    "network": ["api.yourbackend.com"]
  }
}
```

Install this as `~/.kleron/widgets/sys-monitor/`.

### `src/App.vue`

```vue
<template>
  <div class="flyout">
    <h3>System Monitor</h3>
    <div class="stat">
      <span class="label">Memory</span>
      <span class="value">{{ stats.memLabel }}</span>
      <div class="bar">
        <div class="fill" :class="barLevel" :style="{ width: stats.memPct + '%' }"></div>
      </div>
    </div>
    <div class="stat">
      <span class="label">Last updated</span>
      <span class="value">{{ stats.updatedAt }}</span>
    </div>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue'

const kleron = window.kleron

const stats = ref({
  memLabel: '—',
  memPct: 0,
  updatedAt: '—',
})

const barLevel = computed(() => {
  if (stats.value.memPct > 80) return 'high'
  if (stats.value.memPct > 60) return 'warn'
  return 'ok'
})

async function refresh() {
  try {
    const res = await fetch('https://api.yourbackend.com/stats')
    const data = await res.json()
    stats.value = {
      memLabel: `${data.memUsedGb}GB / ${data.memTotalGb}GB`,
      memPct: data.memPct,
      updatedAt: new Date().toLocaleTimeString(),
    }
    kleron.setData({
      memLabel: `${data.memPct}%`,
    })
  } catch {
    stats.value.memLabel = 'Error'
    kleron.setData({ memLabel: 'ERR' })
  }
}

kleron.setData({ memLabel: '—' })
kleron.onRefresh(refresh)
refresh()
</script>

<style scoped>
.flyout { padding: 12px; font-family: var(--font-sans); color: var(--ui-text); }
h3 { margin: 0 0 10px; font-size: var(--text-sm); font-weight: 600; }
.stat { margin-bottom: 10px; }
.label { color: var(--ui-text-muted); display: block; margin-bottom: 2px; font-size: var(--text-xs); }
.value { font-variant-numeric: tabular-nums; }
.bar { height: 6px; background: var(--ui-bg-accented); border-radius: var(--radius-md); margin-top: 4px; }
.fill { height: 100%; border-radius: var(--radius-md); transition: width var(--default-transition-duration) ease; }
.fill.ok { background: var(--ui-success); }
.fill.warn { background: var(--ui-warning); }
.fill.high { background: var(--ui-error); }
</style>
```

### `src/main.js`

The host wrapper's `<body>` has no `#app` node. The bundle creates its own mount point. The wrapper already sets the body's font, size, and text color.

```js
import { createApp } from 'vue'
import App from './App.vue'

const root = document.createElement('div')
document.body.appendChild(root)
createApp(App).mount(root)
```

---

## Important Notes for Vue Widgets

### Accessing `kleron` in components

`window.kleron` is the SDK in the iframe. The parent frame is a different origin.

```js
const kleron = window.kleron
```

Or provide it once:

```js
const app = createApp(App)
app.provide('kleron', window.kleron)
const root = document.createElement('div')
document.body.appendChild(root)
app.mount(root)
```

```vue
<script setup>
import { inject } from 'vue'
const kleron = inject('kleron')
</script>
```

`kleron.onCommand(command, cb)` runs when a thin widget's `action` is `{ "type": "bridge-command", "command": "..." }` or when a `menu` item is chosen. Rich widgets cannot declare `action`.

### Build output requirements

- Format: `iife`. One file named `index.js`, or whatever `entry` the manifest sets.
- Vue and every other dependency are inside that file. The wrapped entry is a classic script, so the shipped file has no `import`.
- Scripts load from the widget folder (`script-src 'self'`). Widget code lives in files in that folder. An inline `<script>` block is refused. Inline `<style>` is allowed.
- Library mode emits CSS as a separate file, and the no-`index.html` wrapper never loads it. The config above injects it into the IIFE with `vite-plugin-css-injected-by-js`; without that plugin, `<style>` blocks are silently dropped. The index.html shape links the stylesheet instead.

### Theming

The host writes its theme onto the widget `<html>` as concrete CSS variables, and sets `color-scheme` plus a `light` or `dark` class. Kleron supports light and dark mode. Tailwind's `dark:` variant works when the widget bundles Tailwind.

Leave the page background unset. The iframe is transparent, so the flyout or panel surface shows through. Style elements with:

- `var(--ui-bg)`, `var(--ui-text)`, `var(--ui-border)`, `var(--ui-primary)`
- `var(--radius-md)`, `var(--font-sans)`

Variables update on theme and color-mode changes. For a canvas or chart:

```js
kleron.onTheme(({ colorMode, vars }) => {
  const primary = vars['--ui-primary']
})
```

`kleron.theme` holds the latest theme, or `null` before the first one arrives. Read colors from `kleron.theme.vars`. The parent document is a separate origin.

### index.html shape

Ship `index.html` when you want module scripts or ordinary Vite CSS output. Kleron serves that file as-is. The SDK script comes first in `<head>`. This is the document a normal Vite app build expects (`build.lib` omitted):

```html
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <script src="/__kleron.js"></script>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/main.js"></script>
  </body>
</html>
```

Vite rewrites the module script to the emitted asset and adds a stylesheet link for CSS imported by your components. Copy the built `index.html` and those assets into the widget folder. They are served from the widget origin, and same-origin imports work. `main.js` can mount `#app` because this document includes it.

A hand-written page can load any file you placed in the folder, for example `<script type="module" src="/app.js"></script>` and `<link rel="stylesheet" href="/style.css">`.

If `/__kleron.js` never runs, the widget is marked failed after 15 seconds.

### Debugging

Open DevTools and pick the `kleron-widget://<id>` frame in the console's context menu.

---

## Build & Install

```bash
npm run build
mkdir -p ~/.kleron/widgets/sys-monitor
cp dist/index.js manifest.json ~/.kleron/widgets/sys-monitor/
```

The folder name `sys-monitor` equals `id`. For the index.html shape, also copy `index.html`, the built script, and the stylesheet into that folder.

Open **Settings → Widgets → Reload**, or run **Widgets: Reload Custom Widgets** from the palette. Discovery also runs at startup. A rejected folder is listed under **Skipped** with the validation error.
