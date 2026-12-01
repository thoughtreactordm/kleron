# Building a Widget with React

React widgets ship as a folder `~/.kleron/widgets/<id>/` containing `manifest.json` and a JavaScript bundle. Vite compiles React and ReactDOM into that bundle. The widget runs in a sandboxed iframe at `kleron-widget://<id>/`. The SDK is `window.kleron`.

---

## Project Setup

```bash
npm create vite@latest my-react-widget -- --template react
cd my-react-widget
```

### `vite.config.js`

This config builds the single-file shape: one IIFE, loaded as a classic script. Bundle React and ReactDOM; leave them out of `rollupOptions.external`.

```js
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Library mode leaves `process.env.NODE_ENV` in place, and React reads it on
  // load; the iframe has no `process`, so without this the bundle throws.
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    lib: {
      entry: 'src/main.jsx',
      name: 'Widget',
      formats: ['iife'],
      fileName: () => 'index.js',
    },
  },
})
```

`npm run build` writes `dist/index.js`. The IIFE must not contain `import` or `require`.

---

## Example: News Feed (rich widget)

A rich widget fetches headlines and renders them in a flyout. Clicking the trigger opens the flyout. If that widget's panel is already open, the click brings the panel forward instead. The folder name must equal `id` (`~/.kleron/widgets/news-feed/`).

`id` matches `^[a-z][a-z0-9-]*$`: a lowercase letter, then lowercase letters, digits, or hyphens. `clock`, `todo`, and `pokemon` are reserved. `apiVersion` must be `1`.

### `manifest.json`

```json
{
  "apiVersion": 1,
  "id": "news-feed",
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
    "network": ["newsapi.org"],
    "shell.openExternal": true
  }
}
```

`refresh.interval` is milliseconds, at least 1000. The host posts `host:refresh` on that schedule, and `kleron.onRefresh` runs. `network` lists host names the widget may fetch. `shell.openExternal` allows `kleron.openExternal` for http(s) URLs. Badge colors are `red`, `blue`, `green`, `yellow`, `orange`, `neutral`, and `primary`.

`permissions.network` adds the host to `connect-src`. The remote server still has to allow a cross-origin request from `kleron-widget://news-feed`.

### `src/App.jsx`

```jsx
import { useState, useEffect, useCallback } from 'react'

const kleron = window.kleron

const API_KEY = 'YOUR_NEWSAPI_KEY'
const API_URL = `https://newsapi.org/v2/top-headlines?country=us&apiKey=${API_KEY}`

function shortTitle(title) {
  if (!title) return 'No news'
  return title.length > 30 ? `${title.slice(0, 30)}…` : title
}

function Article({ article }) {
  return (
    <div style={styles.article}>
      <button
        type="button"
        style={styles.title}
        onClick={() => {
          if (!article.url) return
          kleron.openExternal(article.url).catch((err) => {
            console.error('[news-feed]', err)
          })
        }}
      >
        {article.title}
      </button>
      <p style={styles.meta}>
        {article.source?.name} · {new Date(article.publishedAt).toLocaleTimeString()}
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
      const res = await fetch(API_URL)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      const list = data.articles ?? []
      setArticles(list)
      setError(null)
      kleron.setData({
        headline: shortTitle(list[0]?.title),
        unread: data.totalResults ?? 0,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Request failed'
      setError(message)
      kleron.setData({ headline: 'Error', unread: 0 })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    kleron.setData({ headline: 'Loading…', unread: 0 })
    fetchNews()
    return kleron.onRefresh(fetchNews)
  }, [fetchNews])

  if (loading) return <div style={styles.state}>Loading…</div>
  if (error) return <div style={styles.state}>Error: {error}</div>

  return (
    <div style={styles.container}>
      <div style={styles.header}>Top Headlines</div>
      <div style={styles.list}>
        {articles.map((article, i) => (
          <Article key={i} article={article} />
        ))}
      </div>
    </div>
  )
}

const styles = {
  container: {
    fontFamily: 'var(--font-sans)',
    fontSize: 'var(--text-sm)',
    color: 'var(--ui-text)',
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
  },
  header: {
    padding: '10px 12px',
    fontWeight: 600,
    borderBottom: '1px solid var(--ui-border)',
    flexShrink: 0,
  },
  list: { overflowY: 'auto', flex: 1 },
  article: {
    padding: '8px 12px',
    borderBottom: '1px solid var(--ui-border)',
    borderRadius: 'var(--radius-md)',
  },
  title: {
    color: 'var(--ui-primary)',
    background: 'none',
    border: 'none',
    padding: 0,
    font: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
    display: 'block',
    lineHeight: 1.4,
  },
  meta: { margin: '3px 0 0', color: 'var(--ui-text-muted)', fontSize: 'var(--text-xs)' },
  state: { padding: 12, color: 'var(--ui-text-muted)', fontFamily: 'var(--font-sans)' },
}
```

Call `kleron.setData` at startup so the trigger has values before the first fetch. `onRefresh` returns an unsubscribe function; return it from `useEffect` so the listener is removed if the component unmounts. Open article URLs with `kleron.openExternal`. A rejection is an `Error` whose message is `denied`, `not found`, `too large`, `write failed`, `error`, or `timeout` (no answer within 30 seconds).

### `src/main.jsx`

The host wrapper's `<body>` has no mount element, so the bundle creates its own.

```jsx
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'

const root = document.createElement('div')
root.id = 'root'
root.style.height = '100%'
document.body.appendChild(root)

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
```

---

## Example: Thin Widget — Clipboard Count

A thin widget keeps a count and shows it on the trigger. It does not render a flyout. The count goes up on `copy` events inside the widget document, as a stand-in for a real source. The widget API does not grant OS clipboard access.

Clicking the trigger runs `action`. Install this one in `~/.kleron/widgets/clipboard/`.

### `manifest.json`

```json
{
  "apiVersion": 1,
  "id": "clipboard",
  "name": "Clipboard",
  "author": "Your Name",
  "type": "thin",
  "icon": "i-lucide-clipboard",
  "trigger": {
    "badge": {
      "bind": "count",
      "hideWhenZero": true,
      "color": { "default": "neutral" }
    },
    "tooltip": { "bind": "label" }
  },
  "action": {
    "type": "bridge-command",
    "command": "clear"
  }
}
```

`action` is valid on thin widgets only. `{ "type": "bridge-command", "command": "clear" }` calls `kleron.onCommand('clear', …)`. A `menu` item `{ "label", "command" }` does the same when chosen. `"confirm": true` on a menu item asks first.

### `src/main.jsx` (thin widget — no component needed)

Use this file as the Vite entry instead of the rich `main.jsx`. It never mounts React.

```js
const kleron = window.kleron

let count = 0

function update() {
  kleron.setData({
    count,
    label: count === 0 ? 'Clipboard empty' : `${count} item${count === 1 ? '' : 's'} copied`,
  })
}

document.addEventListener('copy', () => {
  count++
  update()
})

// onCommand returns an unsubscribe function. This listener stays until the widget is turned off.
kleron.onCommand('clear', () => {
  count = 0
  update()
})

update()
```

A thin widget that only pushes trigger data can be plain JavaScript. Use React when the flyout renders UI.

---

## Important Notes for React Widgets

### `window.kleron`

Read `window.kleron` once at module scope. It is injected by `/__kleron.js` before the entry script runs.

`kleron.setData(obj)` merges a plain JSON object into the widget's data. Trigger `bind` keys read from that object. `kleron.onRefresh(cb)`, `kleron.onCommand(command, cb)`, and `kleron.onTheme(cb)` each return an unsubscribe function. Any number of listeners may be registered; a listener that throws does not stop the others. `onTheme` runs immediately if a theme has already arrived.

```jsx
const kleron = window.kleron

function App() {
  useEffect(() => {
    const offRefresh = kleron.onRefresh(onRefresh)
    const offCommand = kleron.onCommand('clear', onClear)
    return () => {
      offRefresh()
      offCommand()
    }
  }, [])
}
```

Promise-returning calls are checked against `permissions`:

- `kleron.fs.read(path)`, `kleron.fs.write(path, text)`, `kleron.fs.list(path)` when `fs.widget` is `true`. Paths stay inside `~/.kleron/widgets/<id>/data/`, and each file is at most 5 MB.
- `kleron.settings.get(key)` when `settings.read` is `true`. Keys: `appearance.colorMode`, `theme.name`, `theme.darkSurface`, `editor.fontSize`, `editor.fontFamily`, `editor.tabSize`, `editor.formatOnSave`.
- `kleron.openExternal(url)` when `shell.openExternal` is `true`. http(s) only.
- `kleron.request(name, args)` is the generic form of those calls.

An enabled widget starts at launch or reload and keeps running, so badges stay live before the flyout opens. Turning it off in Settings → Widgets destroys the iframe.

### Shipping the document

Two layouts work. Use one of them.

**`index.js` only (the examples above).** Omit `index.html`. Kleron wraps the `entry` (default `index.js`) in a small page: `/__kleron.js` first, then the bundle as a classic `<script>`. The wrapper `<body>` has no mount element and already uses Kleron's font, text size, and text color. The bundle creates its mount node. `entry`, if you set it, is a relative path inside the folder: no `..`, no absolute path.

Do not `import` a CSS file from this bundle. Vite would emit it beside `index.js`, and the wrapper would not load it. Put presentation in JS, as the news example does, or use your own `index.html` and link a stylesheet.

**Your own `index.html`.** If the folder contains `index.html`, that file is the document and is served as-is. Load the SDK in `<head>` before any widget code. You may then use a mount node and a module script, plus any other file in the folder (`/style.css`, images, fonts):

```html
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <script src="/__kleron.js"></script>
    <link rel="stylesheet" href="/style.css">
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/app.js"></script>
  </body>
</html>
```

Same-origin imports from `/app.js` are allowed. This shape is a normal Vite app build, not `build.lib`. Copy the whole build output into the widget folder so those paths resolve. A Vite project `index.html` belongs here only after you add `/__kleron.js`; do not copy it next to an IIFE `index.js`.

Every response sends a Content Security Policy of `script-src 'self'`. Scripts must be files in the widget folder. CDN scripts and inline `<script>` blocks are refused. Inline styles and `<style>` are allowed (`style-src 'self' 'unsafe-inline'`). If `/__kleron.js` never runs, the widget is marked failed after 15 seconds. Settings → Widgets, the widget's panel, and a toast report why.

### Theming

Leave the page background unset. The iframe is transparent, so the flyout surface shows through. Paint with the variables the host writes onto `<html>`:

```css
color: var(--ui-text);
background: var(--ui-bg);
border: 1px solid var(--ui-border);
border-radius: var(--radius-md);
font-family: var(--font-sans);
```

`var(--ui-primary)` and the rest of the `--ui-*` tokens are concrete values for the active theme. Kleron supports light and dark. The SDK sets `color-scheme` and a `light` or `dark` class on `<html>`, and updates the variables when the theme changes.

For canvas or charts:

```js
const offTheme = kleron.onTheme(({ colorMode, vars }) => {
  const primary = vars['--ui-primary']
  // colorMode is 'light' or 'dark'
})
```

Return `offTheme` from `useEffect` to unsubscribe. Read `kleron.theme.vars` after the first theme arrives (`kleron.theme` is `null` until then). The widget origin is separate from Kleron's, so reading the parent document's CSS throws.

### Debugging

Open DevTools and choose the `kleron-widget://<id>` frame from the console's context menu.

---

## Build & Install

```bash
npm run build
mkdir -p ~/.kleron/widgets/news-feed
cp dist/index.js ~/.kleron/widgets/news-feed/
cp manifest.json ~/.kleron/widgets/news-feed/
```

The directory name is the manifest `id`. Put `manifest.json` at the project root before copying. The clipboard widget uses `~/.kleron/widgets/clipboard/` the same way.

Reload from **Settings → Widgets → Reload**, or run **Widgets: Reload Custom Widgets** from the command palette (it can be bound as a shortcut). Discovery also runs at startup. A folder that fails validation is listed under **Skipped** with the error; any invalid field rejects the whole widget.
