# Building a Widget with Vanilla JS

No build step required. Vanilla JS widgets run directly in AllUrBase's sandboxed iframe — write your `index.js`, drop it next to a `manifest.json`, and you're done.

---

## Example: Pomodoro Timer (thin widget)

This widget runs a 25-minute countdown and displays the remaining time in the bottom bar. When the timer finishes, the badge pulses.

### `manifest.json`

```json
{
  "id": "com.example.pomodoro",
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

### `index.js`

```js
const WORK_DURATION = 25 * 60  // seconds

let remaining = WORK_DURATION
let running = false
let interval = null

function formatTime(secs) {
  const m = Math.floor(secs / 60).toString().padStart(2, '0')
  const s = (secs % 60).toString().padStart(2, '0')
  return `${m}:${s}`
}

function render() {
  bridge.setData({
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

// Initial render
render()

// Toggle start/pause on trigger click
bridge.onCommand('toggle', () => {
  if (remaining === 0) {
    // Reset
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

Polls the GitHub Notifications API and shows an unread count badge.

### `manifest.json`

```json
{
  "id": "com.example.gh-notifications",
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
          { "when": "count > 5", "color": "orange" },
          { "when": "count > 20", "color": "red" }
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
const TOKEN = 'ghp_YOUR_TOKEN_HERE'   // ideally loaded from config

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
    bridge.setData({
      count: items.length,
      summary: items.length === 0
        ? 'No unread notifications'
        : `${items.length} unread notification${items.length === 1 ? '' : 's'}`
    })
  } catch (err) {
    bridge.setData({ count: 0, summary: `Error: ${err.message}` })
  }
}

// Initial load
bridge.setData({ count: 0, summary: 'Loading…' })
refresh()

// Handle scheduled refresh and focus refresh
bridge.onRefresh(refresh)
```

---

## Directory Layout

```
~/.allurbase/widgets/
└── gh-notifications/
    ├── manifest.json
    └── index.js
```

---

## Tips

- The iframe has **no module system**. Do not use `import` or `require`.
- `fetch()` works natively — no polyfill needed.
- `console.log()` output appears in the DevTools of the iframe's browsing context. Open DevTools → Sources → find the srcdoc frame to inspect.
- Keep entry files self-contained. If you need a library (e.g. `date-fns`), inline the relevant functions or bundle them with a tool like `esbuild --bundle --format=iife`.
