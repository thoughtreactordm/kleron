# Building a Widget with React

React widgets are compiled to a self-contained IIFE bundle using Vite. The compiled output runs inside AllUrBase's sandboxed iframe — React and ReactDOM must be bundled into the output file.

---

## Project Setup

```bash
npm create vite@latest my-react-widget -- --template react
cd my-react-widget
# React and ReactDOM are already installed by the template
```

### `vite.config.js`

```js
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    lib: {
      entry: 'src/main.jsx',
      name: 'Widget',
      formats: ['iife'],
      fileName: () => 'index.js',
    },
    rollupOptions: {
      // Bundle React — do NOT externalize it
    },
  },
})
```

Run `npm run build`. Output: `dist/index.js`.

---

## Example: News Feed (rich widget)

A rich widget that fetches headlines and renders them in a scrollable flyout.

### `manifest.json`

```json
{
  "id": "com.example.news-feed",
  "name": "News Feed",
  "author": "Your Name",
  "type": "rich",
  "icon": "i-lucide-newspaper",
  "trigger": {
    "label": { "bind": "headline" },
    "badge": {
      "bind": "unread",
      "hideWhenZero": true,
      "color": { "default": "blue" }
    },
    "tooltip": { "static": "Latest news" }
  },
  "flyout": { "width": 340, "height": 400 },
  "refresh": { "interval": 300000 },
  "permissions": {
    "network": ["newsapi.org"]
  }
}
```

### `src/App.jsx`

```jsx
import { useState, useEffect, useCallback } from 'react'

// Access bridge from the iframe's global scope
const bridge = window.bridge

const API_KEY = 'YOUR_NEWSAPI_KEY'
const API_URL = `https://newsapi.org/v2/top-headlines?country=us&apiKey=${API_KEY}`

function Article({ article }) {
  return (
    <div style={styles.article}>
      <a href={article.url} style={styles.title} target="_blank" rel="noreferrer">
        {article.title}
      </a>
      <p style={styles.meta}>
        {article.source.name} · {new Date(article.publishedAt).toLocaleTimeString()}
      </p>
    </div>
  )
}

export default function App() {
  const [articles, setArticles] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const fetchNews = useCallback(async () => {
    try {
      setLoading(true)
      const res = await fetch(API_URL)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setArticles(data.articles ?? [])
      setError(null)
      bridge.setData({
        headline: data.articles?.[0]?.title?.slice(0, 30) + '…' ?? 'No news',
        unread: data.totalResults ?? 0
      })
    } catch (err) {
      setError(err.message)
      bridge.setData({ headline: 'Error', unread: 0 })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchNews()
    bridge.onRefresh(fetchNews)
  }, [fetchNews])

  if (loading) return <div style={styles.state}>Loading…</div>
  if (error)   return <div style={styles.state}>Error: {error}</div>

  return (
    <div style={styles.container}>
      <div style={styles.header}>Top Headlines</div>
      <div style={styles.list}>
        {articles.map((a, i) => <Article key={i} article={a} />)}
      </div>
    </div>
  )
}

const styles = {
  container: { fontFamily: 'sans-serif', fontSize: 13, color: '#e2e8f0', height: '100%', display: 'flex', flexDirection: 'column' },
  header:    { padding: '10px 12px', fontWeight: 600, borderBottom: '1px solid #334155', flexShrink: 0 },
  list:      { overflowY: 'auto', flex: 1 },
  article:   { padding: '8px 12px', borderBottom: '1px solid #1e293b' },
  title:     { color: '#93c5fd', textDecoration: 'none', display: 'block', lineHeight: 1.4 },
  meta:      { margin: '3px 0 0', color: '#64748b', fontSize: 11 },
  state:     { padding: 12, color: '#94a3b8', fontFamily: 'sans-serif' },
}
```

### `src/main.jsx`

```jsx
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
```

### `index.html` (dev only)

```html
<!DOCTYPE html>
<html>
  <head>
    <title>Widget Dev</title>
    <style>* { box-sizing: border-box; margin: 0; }</style>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
```

---

## Example: Thin Widget — Clipboard Count

A thin widget that tracks clipboard history length (simulated). Demonstrates a React widget that only uses the trigger — no flyout rendered.

### `manifest.json`

```json
{
  "id": "com.example.clipboard",
  "name": "Clipboard",
  "author": "Your Name",
  "type": "thin",
  "icon": "i-lucide-clipboard",
  "trigger": {
    "badge": {
      "bind": "count",
      "hideWhenZero": true,
      "color": { "default": "slate" }
    },
    "tooltip": { "bind": "label" }
  },
  "action": {
    "type": "bridge-command",
    "command": "clear"
  }
}
```

### `src/main.jsx` (thin widget — no component needed)

```js
// For thin widgets, you often don't need React at all.
// React shines for rich flyout widgets.
// But if you want state management, you can use React without mounting to DOM:

import { useState } from 'react'

const bridge = window.bridge

let count = 0

function update() {
  bridge.setData({
    count,
    label: count === 0 ? 'Clipboard empty' : `${count} item${count === 1 ? '' : 's'} copied`
  })
}

// Simulate clipboard events
document.addEventListener('copy', () => {
  count++
  update()
})

bridge.onCommand('clear', () => {
  count = 0
  update()
})

update()
```

> Tip: For thin widgets that only push data to the trigger, plain JS is simpler. Use React when you need the flyout to render a rich, stateful UI.

---

## Important Notes for React Widgets

### Accessing the bridge

The `bridge` object lives on `window` inside the iframe:

```js
const bridge = window.bridge
```

In React components, access it module-level (not inside the component) to avoid re-creating references:

```jsx
const bridge = window.bridge  // module level, outside components

function App() {
  useEffect(() => {
    bridge.onRefresh(() => { /* ... */ })
  }, [])
}
```

### Build output requirements

- Format: `iife` — not `es` or `cjs`
- React and ReactDOM must be bundled (do not externalize)
- Output: single `index.js` file
- The iframe document must include a `<div id="root">` — Vite's IIFE build does not inject one. Either customize the iframe HTML template or ensure your entry targets an existing element

### Customizing the iframe document

If you need `<div id="root">` in the iframe, the simplest approach is to create the element in your entry file:

```jsx
// src/main.jsx
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'

const root = document.createElement('div')
root.id = 'root'
document.body.appendChild(root)

ReactDOM.createRoot(root).render(<App />)
```

This way the bundle works in any iframe regardless of what HTML the host generates.

---

## Build & Install

```bash
npm run build
mkdir -p ~/.allurbase/widgets/news-feed
cp dist/index.js ~/.allurbase/widgets/news-feed/
cp manifest.json ~/.allurbase/widgets/news-feed/
```

Restart AllUrBase to load the widget.
