# Building a Widget with Vanilla JS

A widget is a folder at `~/.kleron/widgets/<id>/` containing `manifest.json` and its files. The folder name must equal `manifest.id`. `id` matches `^[a-z][a-z0-9-]*$`: a lowercase letter, then lowercase letters, digits, or hyphens. No dots. `clock`, `todo`, and `pokemon` are reserved. `apiVersion` must be `1`.

No build step is required for a single `index.js`. Kleron runs the widget in a sandboxed iframe at `kleron-widget://<id>/` and injects the SDK as `window.kleron`.

---

## Example: Pomodoro Timer (thin widget)

A 25-minute countdown. The trigger label shows the time remaining. At zero, `pulse` shows a pulsing dot. Clicking the trigger runs `action`.

`action` is valid on thin widgets only. `{ "type": "bridge-command", "command": "toggle" }` calls `kleron.onCommand('toggle', ...)`. A `menu` item's `command` is delivered the same way (`confirm: true` asks first).

An enabled widget keeps running in the background, so the timer continues while only the trigger is visible.

### `manifest.json`

```json
{
  "apiVersion": 1,
  "id": "pomodoro",
  "name": "Pomodoro",
  "author": "Your Name",
  "type": "thin",
  "icon": "i-lucide-timer",
  "trigger": {
    "label": { "bind": "display" },
    "tooltip": { "bind": "phase" },
    "pulse": { "bind": "done" }
  },
  "action": {
    "type": "bridge-command",
    "command": "toggle"
  }
}
```

Install this as `~/.kleron/widgets/pomodoro/`.

### `index.js`

```js
const WORK_DURATION = 25 * 60 // seconds

let remaining = WORK_DURATION
let running = false
let interval = null

function formatTime(secs) {
  const m = Math.floor(secs / 60).toString().padStart(2, '0')
  const s = (secs % 60).toString().padStart(2, '0')
  return `${m}:${s}`
}

function render() {
  kleron.setData({
    display: formatTime(remaining),
    phase: running ? 'Focus session active' : 'Click to start',
    done: remaining === 0
  })
}

function tick() {
  if (!running) return
  if (remaining > 0) {
    remaining--
    render()
  } else {
    clearInterval(interval)
    interval = null
    running = false
    render()
  }
}

render()

kleron.onCommand('toggle', () => {
  if (remaining === 0) {
    remaining = WORK_DURATION
    running = true
  } else {
    running = !running
  }

  if (running && !interval) {
    interval = setInterval(tick, 1000)
  } else if (!running && interval) {
    clearInterval(interval)
    interval = null
  }
  render()
})
```

---

## Example: GitHub Notifications (thin widget with badge)

Polls the GitHub Notifications API and shows an unread count. `permissions.network` is the fetch allowlist. `shell-open` needs `permissions["shell.openExternal"]: true` and an `http` or `https` URL.

`refresh.interval` is milliseconds, at least 1000. `onFocus: true` also sends a refresh when the Kleron window regains focus.

Badge colors are `red`, `blue`, `green`, `yellow`, `orange`, `neutral`, and `primary`. The first matching `when` rule wins, so the narrower rule comes first. `when` is `<dataKey> <op> <number>` with op one of `>` `<` `>=` `<=` `==` `!=`.

### `manifest.json`

```json
{
  "apiVersion": 1,
  "id": "gh-notifications",
  "name": "GitHub Notifications",
  "author": "Your Name",
  "type": "thin",
  "icon": "i-lucide-bell",
  "trigger": {
    "badge": {
      "bind": "count",
      "hideWhenZero": true,
      "color": {
        "default": "blue",
        "rules": [
          { "when": "count > 20", "color": "red" },
          { "when": "count > 5", "color": "orange" }
        ]
      }
    },
    "tooltip": { "bind": "summary" }
  },
  "action": {
    "type": "shell-open",
    "url": "https://github.com/notifications"
  },
  "refresh": { "interval": 60000, "onFocus": true },
  "permissions": {
    "network": ["api.github.com"],
    "shell.openExternal": true
  }
}
```

### `index.js`

```js
// Replace before use. With "fs.widget": true, kleron.fs.read('token.txt')
// reads a file in the widget data directory.
const TOKEN = 'ghp_YOUR_TOKEN_HERE'

async function fetchNotifications() {
  const res = await fetch('https://api.github.com/notifications', {
    headers: {
      Authorization: `token ${TOKEN}`,
      Accept: 'application/vnd.github+json'
    }
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

async function refresh() {
  try {
    const items = await fetchNotifications()
    kleron.setData({
      count: items.length,
      summary: items.length === 0
        ? 'No unread notifications'
        : `${items.length} unread notification${items.length === 1 ? '' : 's'}`
    })
  } catch (err) {
    kleron.setData({ count: 0, summary: `Error: ${err.message}` })
  }
}

kleron.setData({ count: 0, summary: 'Loading…' })
refresh()

kleron.onRefresh(refresh)
```

---

## Directory Layout

The folder name equals `id`.

```
~/.kleron/widgets/gh-notifications/
├── manifest.json
└── index.js
```

Open **Settings → Widgets → Reload**, or run the palette command **Widgets: Reload Custom Widgets**. Discovery also runs at startup. Any invalid field rejects the whole widget; the folder is listed under **Skipped** with the validation error.

---

## Theming

On load, and whenever the theme or color mode changes, the host sets concrete CSS variables on the widget's `<html>`, plus `color-scheme` and a `light` or `dark` class. Kleron supports light and dark mode.

Use the same variables as Kleron's UI on your own elements. Leave the `html` and `body` background unset so the panel or flyout surface shows through the transparent iframe. The wrapper already sets the body's font, text size, and text color.

```css
.card {
  color: var(--ui-text);
  background: var(--ui-bg);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  font-family: var(--font-sans);
}
.title { color: var(--ui-primary); }
```

For a canvas or chart, read the live values:

```js
kleron.onTheme(({ colorMode, vars }) => {
  const primary = vars['--ui-primary']
  // colorMode is 'light' or 'dark'
})
```

`kleron.theme` is the latest `{ colorMode, vars }`, or `null` before the first theme arrives. The parent document is a separate origin.

---

## Tips

Two document shapes:

1. **No `index.html`.** Kleron wraps `entry` (default `index.js`) in a page that loads `/__kleron.js`, then the entry as a classic `<script>`. Ship one self-contained file with no `import`. To include a library, bundle it to a single IIFE (`esbuild --bundle --format=iife`) and use that file as the entry.
2. **`index.html`.** The file is served as-is. Load the SDK in `<head>` before any widget code. A module script and same-origin imports are fine:

```html
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <script src="/__kleron.js"></script>
  </head>
  <body>
    <script type="module" src="/app.js"></script>
  </body>
</html>
```

Every file in the widget folder is served from the widget origin (`/style.css`, `/assets/app.js`, images, fonts). `script-src 'self'` allows those scripts. Widget code lives in files in the folder; an inline `<script>` block is refused. Inline styles and `<style>` are allowed. A network permission allows `fetch`, images, and WebSockets to that host. It does not allow a remote script.

`fetch()` needs no polyfill. The host must be listed in `permissions.network`.

Open DevTools and pick the `kleron-widget://<id>` frame in the console's context menu. If the SDK never connects (for example `index.html` omits `/__kleron.js`), the widget is marked failed after 15 seconds. Settings, the widget panel, and a toast say why.
