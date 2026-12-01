---
name: build-kleron-rich-widget
description: Interactive wizard that scaffolds a Kleron rich widget (bottom-bar trigger and flyout) into ~/.kleron/widgets/<id>/ using window.kleron and the host theme CSS variables.
argument-hint: [optional widget name to pre-fill]
allowed-tools:
  - AskUserQuestion
  - Write
  - Bash
  - Read
  - TodoWrite
---

# /build-kleron-rich-widget

<objective>
Guide the user through building a Kleron **rich widget**. It has a bottom-bar trigger and a popover flyout. Clicking the trigger opens the flyout. If its panel is open, the click brings that panel forward instead. The flyout and the panel show the same sandboxed document (`kleron-widget://<id>/`).

Write a valid `manifest.json` and the entry files to `~/.kleron/widgets/<id>/`. The folder name equals `id`. Explain any build step.
</objective>

<process>

Ask one question at a time with `AskUserQuestion`. Wait for the answer before the next question.

## Phase 1 — Identity

**Q1 — Name**
Ask: "What's the name of your widget? This is the Settings label, the default tooltip, and the default panel tab title."
→ Store as `name`. Non-empty. If the user passed an argument, pre-fill and confirm.

**Q2 — ID**
Ask: "What's the widget ID? Lowercase letters, digits, and hyphens, starting with a letter (for example `build-status`). The folder name must equal this id. `clock`, `todo`, and `pokemon` are reserved."
→ Store as `id`. Accept only `^[a-z][a-z0-9-]*$`. Reject dots and reverse-domain ids. Suggest a slug of `name`.

**Q3 — Author**
Ask: "Who's the author? (Your name or organization)"
→ Store as `author`. Non-empty.

**Q4 — URL** (multiple choice)
Ask: "Do you want a homepage or documentation URL? Settings → Widgets shows it as Source. It must be http or https."
Options:
- Yes — I'll provide a URL
- No — skip this

→ If yes, ask for the URL. Store as `url` only when it is `http:` or `https:`. Otherwise ask again.

## Phase 2 — Flyout

**Q5 — What does the flyout show?**
Ask: "Describe what you want to display inside the flyout. What data does it show? What can the user interact with?"
→ Store as `description`. Use it to scaffold the DOM and comments.

**Q6 — Flyout dimensions** (multiple choice)
Ask: "What size should the flyout be? Width defaults to 280. Omit height to size to content, up to 400px."
Options:
- Small (280 × 300) — compact status or quick info
- Medium (340 × 480) — standard panel with some content
- Large (480 × 600) — data-heavy or interactive dashboard
- Custom — I'll specify width and height

→ Map presets to pixels. If custom, ask for width, then height. Height may be skipped.
→ Store as `flyout.width` and, when given, `flyout.height`.

**Q6a — Dockable panel** (multiple choice)
Ask: "Also offer a dockable panel? It shows the same running widget as the flyout. One panel per widget, and it cannot be popped out to its own window."
Options:
- No — trigger and flyout only
- Yes — also a dockable panel

→ If yes, ask for `panel.title` (Enter uses `name`), `panel.defaultSlot` (`left`, `right`, or `bottom`), and optional `minWidth` / `minHeight` in pixels.
→ Write a `panel` object and omit `surfaces`. A `panel` block defaults surfaces to gadget and panel. The tab shows the widget icon and `panel.title`, or `name`. The palette command is "Open <title> Widget"; the add-panel picker lists it too.
→ Set `surfaces` to `["panel"]` and omit `trigger` only when the user explicitly wants no bottom-bar trigger. This wizard still asks the trigger questions unless they say that.

## Phase 3 — Styling

**Q7 — How do you want to style the flyout?** (multiple choice)
Ask: "How do you want to style the flyout? This chooses the files to generate."

Options:
1. **Native Kleron style** — Theme CSS variables the SDK applies. No build step.
2. **Plain CSS + vanilla JS** — Your own layout in one file. No build step. Same theme variables.
3. **Vue 3** — Vite build. The output is one IIFE bundle.
4. **React** — Vite build. The output is one IIFE bundle.
5. **Svelte** — Vite build. The output is one IIFE bundle.

→ Store as `styleApproach` ∈ `native | vanilla | vue | react | svelte`.

When they choose native or vanilla, tell them before the next question:

> The SDK writes the current theme onto the widget document and updates it when the theme or color mode changes. Style with `var(--ui-bg)`, `var(--ui-bg-elevated)`, `var(--ui-text)`, `var(--ui-text-muted)`, `var(--ui-border)`, `var(--ui-primary)`, `var(--radius-md)`, `var(--font-sans)`, and `var(--text-sm)`. Leave the page background unset so the flyout or panel surface shows through. Support light and dark. For canvas or chart colors, call `kleron.onTheme(({ colorMode, vars }) => …)` and read `vars['--ui-primary']`. The document origin is `kleron-widget://<id>`. Never read `window.parent`.

When they choose vue, react, or svelte, ask:

**Q7a — Build setup**
Ask: "Do you already have a Vite project, or should I generate one?"
Options:
- Generate from scratch — `package.json`, `vite.config.js`, and source files
- I already have a Vite setup — just the entry component

→ Store as `buildSetup` ∈ `generate | existing`.

When they choose Svelte and `buildSetup === "generate"`, ask:

**Q7b — Svelte version**
Ask: "Which Svelte version?"
Options:
- Svelte 5 (runes: `$state`, `$effect`)
- Svelte 4 (`let` + `onMount`)

→ Store as `svelteVersion` ∈ `5 | 4`.

## Phase 4 — Trigger

**Q8 — Icon**
Ask: "Which Lucide icon for the trigger? Enter the name without `i-lucide-` (for example `layout-dashboard`). Browse lucide.dev if you want."
→ Store as `icon`: `"i-lucide-<answer>"`. Non-empty.

**Q9 — Label** (multiple choice)
Ask: "Should the trigger show a text label?"
Options:
- No label (icon only)
- Static label (always the same text)
- Dynamic label (bound to data your widget sets)

→ Static: ask for the text → `trigger.label = "<text>"`.
→ Dynamic: ask for the data key → `trigger.label = { "bind": "<key>" }`.
→ No label: omit `label`.

**Q10 — Badge** (multiple choice)
Ask: "Should the trigger show a numeric badge?"
Options:
- No
- Yes

→ If yes, ask for the data key (`badge.bind`), whether to hide it at zero (`hideWhenZero`), and whether to color it.
→ Colors are only `red`, `blue`, `green`, `yellow`, `orange`, `neutral`, `primary`. Any other name renders as `neutral`. Ask again when they name something else.
→ If they want color: ask for `color.default`, then rules one per line: `<dataKey> <op> <number> → <color>`. Ops: `>` `<` `>=` `<=` `==` `!=`. Any data key may appear. The first matching rule wins, so the narrowest rule goes first. Both sides are coerced with `Number()`; a non-numeric value fails the rule.
→ Shape:

```json
"badge": {
  "bind": "count",
  "hideWhenZero": true,
  "color": {
    "default": "neutral",
    "rules": [{ "when": "count > 10", "color": "red" }]
  }
}
```

Omit `color` when they don't want rules. Omit `badge` when they don't want one.

**Q11 — Tooltip** (multiple choice)
Ask: "Tooltip on hover? Omitting it uses the widget name."
Options:
- No — use the widget name
- Static text
- Dynamic (data-bound)

→ Static: `trigger.tooltip = { "static": "<text>" }`.
→ Dynamic: `trigger.tooltip = { "bind": "<key>" }`.
→ No: omit `tooltip`.

**Q12 — Pulse** (multiple choice)
Ask: "Should the trigger show a pulsing dot when a data value is truthy?"
Options:
- No
- Yes

→ If yes: `trigger.pulse = { "bind": "<key>" }`.

## Phase 5 — Data and refresh

**Q13 — Network** (multiple choice)
Ask: "Does the widget fetch from the internet?"
Options:
- No — local or static content only
- Yes

→ If yes, ask for hostnames, one per line, with no scheme (`api.example.com`). Store as `permissions.network`, an array of those strings.

**Q14 — Auto-refresh** (multiple choice)
Ask: "Should Kleron refresh the widget?"
Options:
- No
- On an interval
- When the Kleron window regains focus
- Both

→ Interval: ask for seconds, at least 1. Store `refresh.interval` as milliseconds (`seconds * 1000`), minimum `1000`. The host sends `host:refresh` on that schedule.
→ On focus: `refresh.onFocus = true`. The host also sends `host:refresh` when the Kleron window regains focus.
→ The widget handles both with `kleron.onRefresh`. Do not add a second timer for the same schedule.

## Phase 6 — Context menu

**Q15 — Context menu** (multiple choice)
Ask: "Right-click menu on the trigger?"
Options:
- No
- Yes

→ If yes, ask how many items. For each item ask: separator, or an action. An action needs a label, a command name, and whether to confirm first.
→ `{ "label": "<text>", "command": "<name>", "confirm": true }` or `{ "separator": true }`. Choosing an item calls `kleron.onCommand`. `confirm: true` asks first. Do not invent a Refresh item.

## Output

Show a short summary and wait for confirmation before writing files.

### Manifest

`type` is `"rich"`. Always include `"apiVersion": 1` and a `trigger` object (`{}` when every trigger field was skipped). Omit keys the user skipped. Omit `action` — it is rejected on rich widgets. Pretty-print with 2-space indent.

Checklist:
- `id` matches `^[a-z][a-z0-9-]*$`, is not `clock`, `todo`, or `pokemon`, and equals the folder name
- `name`, `author`, and `icon` are non-empty
- `url`, when set, is `http:` or `https:`
- `entry`, when set, is a relative path with no `..` and no leading slash or drive
- Badge colors are only the seven names above; `when` is `<dataKey> <op> <number>`
- `refresh.interval`, when set, is a number of milliseconds ≥ 1000
- `permissions.network`, when set, is an array of hostnames
- `panel.defaultSlot`, when set, is `left`, `right`, or `bottom`
- Framework generate: `"entry": "dist/index.js"`. Native and vanilla: omit `entry` (the host loads `index.js`)

### Styling rules

Apply these in every template. Do not hard-code a color palette.

- Use `var(--ui-bg)`, `var(--ui-bg-elevated)`, `var(--ui-text)`, `var(--ui-text-muted)`, `var(--ui-border)`, `var(--ui-primary)`, `var(--radius-md)`, `var(--font-sans)`, `var(--text-sm)`.
- Leave the page background unset. The iframe is transparent.
- Support light and dark. The SDK sets `color-scheme` and a `light` or `dark` class on `<html>`.
- For colors read from JavaScript, call `kleron.onTheme`. It returns an unsubscribe function and fires immediately when a theme is already available.
- Never read `window.parent` or its CSS. That call throws.

### Entry rules

Prefer no `index.html`. Kleron then wraps `entry` (default `index.js`) in a page that loads `/__kleron.js` and then the entry as a classic script. The wrapper body already uses Kleron's font, text size, and text color. The built script must be one IIFE with no `import` and no `export`.

Write a root `index.html` only when the widget needs ES modules. `/__kleron.js` goes in `<head>` before any widget code:

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <script src="/__kleron.js"></script>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <script type="module" src="/app.js"></script>
</body>
</html>
```

No inline `<script>`. No CDN script. `script-src` is `'self'`. Inline `<style>` and style elements are allowed. A widget that never loads `/__kleron.js` is marked failed after 15 seconds.

`window.kleron` already exists when widget code runs. Do not declare it, import it, or create a `bridge` global. `kleron.setData` merges a plain JSON object (under about 64K characters). `kleron.onRefresh`, `kleron.onCommand`, and `kleron.onTheme` each return an unsubscribe function. A listener that throws does not stop the others.

Call `kleron.setData` at startup with every trigger bind key. If the description pins a card into chat, call `kleron.createContextCard({ title, summary, content, metadata })`. `contextCards` is granted unless the manifest sets it to `false`. Fetch only `https://` URLs whose host is in `permissions.network`.

### Template: `native` and `vanilla`

Write one `index.js`. Vanilla uses the same script with a fuller layout stylesheet. No hex, `rgb`, or `hsl` colors.

```js
(function () {
  var style = document.createElement('style')
  style.textContent = [
    'body { margin: 0; color: var(--ui-text); font-family: var(--font-sans); font-size: var(--text-sm); }',
    '.card { background: var(--ui-bg-elevated); color: var(--ui-text); border: 1px solid var(--ui-border); border-radius: var(--radius-md); padding: 12px; }',
    '.muted { color: var(--ui-text-muted); }'
  ].join('\n')
  document.head.appendChild(style)

  var root = document.createElement('div')
  root.className = 'card'
  // DOM from the user's description. Do not set a background on html or body.
  document.body.appendChild(root)

  kleron.setData({ /* every trigger bind key */ })
  kleron.onTheme(function (theme) {
    // theme.colorMode is "light" or "dark". theme.vars["--ui-primary"] for canvas or charts.
  })
  kleron.onRefresh(function () { /* refetch when refresh is set */ })
  // kleron.onCommand("<command>", function () {}) for each menu command
})()
```

When network is set, add `fetchData` to the first allowed host, call it immediately, and call it from `onRefresh`. On failure, show the error in the flyout.

### Template: Vue, React, or Svelte

Generate this only when `buildSetup === "generate"`. The host loads `dist/index.js` and no stylesheet, so inject CSS from the entry script. Do not add a component `<style>` block and do not import a CSS file. Bundle every dependency (`rollupOptions.external` is `[]`). The built file must contain no `import`.

`vite.config.js`. Fill in the two framework-specific lines from the table below:

```js
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue' // framework import, see table
export default defineConfig({
  plugins: [vue()], // framework plugin call, see table
  // Library mode leaves `process.env.NODE_ENV` in place (React and Vue read it);
  // the iframe has no `process`.
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    lib: {
      entry: 'src/index.js', // see table
      formats: ['iife'],
      name: 'Widget',
      fileName: () => 'index.js'
    },
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      external: [],
      output: { inlineDynamicImports: true }
    }
  }
})
```

| Framework | Import | Plugin call | `lib.entry` |
|---|---|---|---|
| Vue | `import vue from '@vitejs/plugin-vue'` | `vue()` | `src/index.js` |
| React | `import react from '@vitejs/plugin-react'` | `react()` | `src/index.jsx` |
| Svelte | `import { svelte } from '@sveltejs/vite-plugin-svelte'` | `svelte({ emitCss: false })` | `src/index.js` |

`emitCss: false` keeps any Svelte component styles inside the bundle, which matters because the host never loads a separate CSS file. `package.json` name is the widget id, `"private": true`, scripts `"build": "vite build"` and `"dev": "vite build --watch"`. Dependencies: Vue `vue` + `@vitejs/plugin-vue`; React `react` + `react-dom` + `@vitejs/plugin-react`; Svelte 5 `svelte@^5` + `@sveltejs/vite-plugin-svelte`; Svelte 4 `svelte@^4` + the matching plugin. Dev dependency `vite`.

Entry files pass `window.kleron` in. Insert the style element from the native template before mounting. Do not set a page background.

Vue `src/index.js`:

```js
import { createApp } from 'vue'
import App from './App.vue'
const app = createApp(App)
app.provide('kleron', window.kleron)
const el = document.createElement('div')
document.body.appendChild(el)
app.mount(el)
```

Vue `src/App.vue`: `const kleron = inject('kleron')`. On mount, `kleron.setData`, then `kleron.onTheme` and `kleron.onRefresh`. On unmount, call both unsubscribe functions. Scaffold the template from `description`.

React `src/index.jsx`: `createRoot(el).render(<App kleron={window.kleron} />)`. In `App`, register the same calls inside `useEffect` and return a cleanup that unsubscribes.

Svelte 5 `src/index.js`: `mount(App, { target: el, props: { kleron: window.kleron } })` with `mount` imported from `svelte`. Component: `let { kleron } = $props()`, and `onMount` returns the unsubscribe calls.

Svelte 4: `new App({ target: el, props: { kleron: window.kleron } })`. Component: `export let kleron`.

When `buildSetup === "existing"`, write only the component file and show the entry pattern above. Tell them to point `entry` at one self-contained IIFE, or to ship a root `index.html` that loads `/__kleron.js` first.

### Write the files

1. `mkdir -p ~/.kleron/widgets/<id>` (`~` is the home directory; `%USERPROFILE%` on Windows).
2. Write `manifest.json`.
3. Write the source files under that directory.

The widget folder may be a symlink to a project elsewhere. A symlink inside the folder that points outside it is refused.

### Tell the user

- List the files written.
- List every data key `kleron.setData` must keep updated, and the `onRefresh` / `onCommand` / `onTheme` handlers. Mention that each returns an unsubscribe function.
- For a framework build:

```bash
cd ~/.kleron/widgets/<id>
npm install
npm run build
```

Kleron loads `dist/index.js`. Rebuild after source changes. `npm run dev` watches the bundle. Then reload.

- Reload with **Settings → Widgets → Reload**, or the palette command **Widgets: Reload Custom Widgets** (it can be bound as a shortcut). No restart. An enabled widget keeps running in the background, so badges update before the flyout opens. Turning it off stops the iframe; turning it on starts a fresh one.
- A rejected manifest is listed under **Skipped** with the validation error.
- "Failed to load" means `/__kleron.js` never ran. In DevTools, inspect the `kleron-widget://<id>` frame.
- Point them at `docs/widgets/README.md` for the API.

</process>

<notes>
- One question at a time. Confirm the summary before writing files.
- A trigger-only widget with no flyout belongs to `/build-kleron-thin-widget`.
- Never tell the user to read parent CSS, and never describe Kleron as dark-only.
- The manifest action type `bridge-command` is a thin-widget field. Do not put `action` on a rich manifest. The SDK global is `window.kleron`.
- Lucide names: lucide.dev. Store `i-lucide-<name>`.

## Installation

```bash
cp docs/widgets/skills/build-kleron-rich-widget.md ~/.claude/commands/build-kleron-rich-widget.md
```
</notes>
