# Building a Widget with Vue 3

Vue 3 widgets are compiled to a self-contained IIFE bundle using Vite. The compiled `index.js` is dropped into `~/.allurbase/widgets/<your-widget>/` alongside a `manifest.json`.

Because the widget runs in a sandboxed iframe with no module loader, the bundle must include Vue itself (or use the CDN build injected into the iframe's HTML). The approach below uses Vite's IIFE output with Vue bundled in — no external imports required at runtime.

---

## Project Setup

```bash
npm create vite@latest my-vue-widget -- --template vanilla
cd my-vue-widget
npm install vue
```

### `vite.config.js`

```js
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  build: {
    lib: {
      entry: 'src/main.js',
      name: 'Widget',
      formats: ['iife'],
      fileName: () => 'index.js',
    },
    rollupOptions: {
      // Bundle Vue — do NOT externalize it
    },
    outDir: '../dist',  // adjust to your deploy target
  },
})
```

Run `npm run build` to produce `dist/index.js`.

---

## Example: CPU / Memory Monitor (rich widget with flyout)

A rich widget that shows current memory usage in the trigger and renders a detailed flyout.

### `manifest.json`

```json
{
  "id": "com.example.sys-monitor",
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

### `src/App.vue`

```vue
<template>
  <div class="flyout">
    <h3>System Monitor</h3>
    <div class="stat">
      <span class="label">Memory</span>
      <span class="value">{{ stats.memLabel }}</span>
      <div class="bar">
        <div class="fill" :style="{ width: stats.memPct + '%', background: barColor }"></div>
      </div>
    </div>
    <div class="stat">
      <span class="label">Last updated</span>
      <span class="value">{{ stats.updatedAt }}</span>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'

// Access bridge from the parent frame's scope
const bridge = window.parent.bridge ?? window.bridge

const stats = ref({
  memLabel: '—',
  memPct: 0,
  updatedAt: '—',
})

const barColor = computed(() =>
  stats.value.memPct > 80 ? '#ef4444' :
  stats.value.memPct > 60 ? '#f59e0b' : '#22c55e'
)

async function refresh() {
  try {
    const res = await fetch('https://api.yourbackend.com/stats')
    const data = await res.json()
    stats.value = {
      memLabel: `${data.memUsedGb}GB / ${data.memTotalGb}GB`,
      memPct: data.memPct,
      updatedAt: new Date().toLocaleTimeString(),
    }
    // Push trigger data to the host
    bridge.setData({
      memLabel: `${data.memPct}%`,
    })
  } catch {
    stats.value.memLabel = 'Error'
    bridge.setData({ memLabel: 'ERR' })
  }
}

onMounted(() => {
  refresh()
  bridge.onRefresh(refresh)
})
</script>

<style scoped>
.flyout { padding: 12px; font-family: sans-serif; font-size: 13px; color: #e2e8f0; }
h3 { margin: 0 0 10px; font-size: 14px; font-weight: 600; }
.stat { margin-bottom: 10px; }
.label { color: #94a3b8; display: block; margin-bottom: 2px; }
.value { font-variant-numeric: tabular-nums; }
.bar { height: 6px; background: #334155; border-radius: 3px; margin-top: 4px; }
.fill { height: 100%; border-radius: 3px; transition: width 0.3s ease; }
</style>
```

### `src/main.js`

```js
import { createApp } from 'vue'
import App from './App.vue'

createApp(App).mount('#app')
```

### `index.html` (Vite dev only — not shipped)

```html
<!DOCTYPE html>
<html>
  <head><title>Widget Dev</title></head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/main.js"></script>
  </body>
</html>
```

---

## Important Notes for Vue Widgets

### Accessing the bridge in components

The `bridge` object is injected into the iframe's global scope. In a Vue component inside the iframe, access it via `window.bridge`:

```js
// In setup() or <script setup>
const bridge = window.bridge
```

Or provide it at the app level:

```js
// main.js
const app = createApp(App)
app.provide('bridge', window.bridge)
app.mount('#app')
```

```vue
<!-- In any component -->
<script setup>
import { inject } from 'vue'
const bridge = inject('bridge')
</script>
```

### Build output requirements

- Format: `iife` (immediately-invoked function expression) — not `es` or `cjs`
- All dependencies must be bundled — no external CDN links or `import` statements in output
- Single output file named `index.js` (or matching your manifest's `entry`)

### Styling

For rich widgets, the flyout is rendered inside the iframe's document. You have full CSS control. Avoid relying on the host app's CSS variables or Tailwind classes — they are not available inside the iframe.

---

## Build & Install

```bash
npm run build
cp dist/index.js ~/.allurbase/widgets/sys-monitor/
cp manifest.json ~/.allurbase/widgets/sys-monitor/
```

Restart AllUrBase to load the widget.
