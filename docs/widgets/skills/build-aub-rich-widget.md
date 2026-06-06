---
name: build-aub-rich-widget
description: Interactive wizard that guides the user through building a Kleron rich widget — asks questions about styling approach (native Kleron CSS vars, plain CSS, Vue, React, or Svelte), then generates a valid manifest.json and a fully scaffolded index.js (or build-ready project files) written to ~/.kleron/widgets/<id>/
argument-hint: [optional widget name to pre-fill]
allowed-tools:
  - AskUserQuestion
  - Write
  - Bash
  - Read
  - TodoWrite
---

# /build-aub-rich-widget

<objective>
Guide the user through building a Kleron **rich widget** step by step, using targeted questions to gather all required configuration and styling preferences. A rich widget has a trigger button in the taskbar **and** a flyout panel that opens on click. The flyout can contain any HTML/CSS/JS content rendered in an iframe, or a Vue component for built-in widgets.

At the end, write the fully valid `manifest.json` and scaffolded `index.js` (plus framework-specific config files if a JS framework was chosen) to `~/.kleron/widgets/<id>/`, and explain any build step required.
</objective>

<process>

## Phase 1 — Identity

Use `AskUserQuestion` for each question. Pause between questions to incorporate the user's answer.

**Q1 — Name**
Ask: "What's the name of your widget? This appears in the Settings panel and flyout header."
→ Store as `name`. If the user passed an argument, pre-fill and confirm.

**Q2 — ID**
Ask: "What's the widget ID? Use reverse-domain format (e.g. `com.yourname.my-widget`). Suggestion: `com.local.<slugified-name>`"
→ Store as `id`. Validate: only lowercase letters, numbers, dots, hyphens.

**Q3 — Author**
Ask: "Who's the author? (Your name or organization)"
→ Store as `author`.

**Q4 — URL** (multiple choice)
Ask: "Do you want to include a homepage or documentation URL?"
Options:
- Yes — I'll provide a URL
- No — skip this

→ If yes, ask for the URL as a follow-up. Store as `url`.

---

## Phase 2 — Flyout

**Q5 — What does the flyout show?**
Ask: "Describe what you want to display inside the flyout panel. What data does it show? What can the user interact with?"
→ Store as `description` (free text — used to scaffold JS comments and initial HTML structure).

**Q6 — Flyout dimensions** (multiple choice)
Ask: "What size should the flyout panel be?"
Options:
- Small (280 × 300) — compact status or quick info
- Medium (340 × 480) — standard panel with some content
- Large (480 × 600) — data-heavy or interactive dashboard
- Custom — I'll specify width and height

→ Map presets to pixel values. If custom, ask for width then height as follow-ups.
→ Store as `flyout.width` and `flyout.height`.

---

## Phase 3 — Styling Approach (Key Decision)

**Q7 — How do you want to style the flyout?** (multiple choice)
Ask: "How do you want to style the flyout panel? This determines how you write the UI code."

Options:
1. **Native Kleron style** — Mirror the app's dark theme using Kleron CSS variable conventions (no build step, minimal setup, looks native)
2. **Plain CSS + Vanilla JS** — Self-contained HTML/CSS/JS, no build step, full creative control
3. **Vue 3** — Component-based, reactive, Vite IIFE build required
4. **React** — Component-based, reactive, Vite IIFE build required
5. **Svelte** — Component-based, reactive, Vite IIFE build required

→ Store as `styleApproach` ∈ `native | vanilla | vue | react | svelte`.

**If native was chosen**, explain before continuing:
> "Great choice. Kleron runs in dark mode only with a Tailwind v4 + Nuxt UI color system. The widget iframe is sandboxed, so the app's CSS variables aren't automatically inherited — but your widget runs in the same Electron renderer origin, which means you can read the host page's computed CSS variables via `window.parent.getComputedStyle(window.parent.document.documentElement)`. The generated code will do this automatically and apply a consistent dark palette to your flyout."

**If a framework was chosen (vue/react/svelte)**, ask a follow-up:

**Q7a — Build setup**
Ask: "Do you already have a Vite project set up for this widget, or should I generate the config files from scratch?"
Options:
- Generate from scratch — give me `package.json`, `vite.config.*`, and the source file
- I already have a Vite setup — just give me the entry component/file

→ Store as `buildSetup` ∈ `generate | existing`.

**If Svelte was chosen and buildSetup === "generate"**, also ask:

**Q7b — Svelte version**
Ask: "Which version of Svelte are you using?"
Options:
- Svelte 5 (runes: `$state`, `$effect`)
- Svelte 4 (`let` + `onMount`)

→ Store as `svelteVersion` ∈ `5 | 4`.

---

## Phase 4 — Trigger Appearance

**Q8 — Icon**
Ask: "Which Lucide icon for the trigger button? Enter the name without `i-lucide-` (e.g. `layout-dashboard`, `bar-chart`, `terminal`, `brain`)."
→ Store as `icon`. Prefix: `"i-lucide-<answer>"`.

**Q9 — Label** (multiple choice)
Ask: "Should the trigger button show a text label?"
Options:
- No label (icon only)
- Static label (always the same text)
- Dynamic label (bound to data your widget sets)

→ Static: ask "What text?" → `trigger.label = "<text>"`
→ Dynamic: ask "What data key?" → `trigger.label = { bind: "<key>" }`

**Q10 — Badge** (multiple choice)
Ask: "Should the trigger show a numeric badge overlay?"
Options:
- No
- Yes

→ If yes:
  - Ask "What data key holds the count?"
  - Ask "Hide when zero?" (Yes / No)
  - Ask "Do you want color rules?" (Yes / No)
    - If yes: "Describe rules one per line: `<key> <operator> <value> → <color>` (e.g. `errors > 0 → red`). Colors: green, yellow, orange, red, blue, purple, pink, gray."
  Build `trigger.badge`.

**Q11 — Tooltip** (multiple choice)
Ask: "Tooltip on hover?"
Options:
- No
- Static text (ask for text)
- Dynamic (data-bound, ask for key)

**Q12 — Pulse** (multiple choice)
Ask: "Should the trigger pulse to signal something noteworthy?"
Options:
- No
- Yes — pulse when a data value is truthy (ask for key)

---

## Phase 5 — Data & Refresh

**Q13 — Network** (multiple choice)
Ask: "Does your widget fetch data from the internet?"
Options:
- No — local or static content only
- Yes

→ If yes: ask for hostnames, one per line (no `https://`). Build `permissions.network`.

**Q14 — Auto-refresh** (multiple choice)
Ask: "Should the widget auto-refresh?"
Options:
- No
- On an interval (ask for seconds)
- When the app window gains focus
- Both interval and on focus

→ Interval: multiply seconds × 1000 → `refresh.interval`.

---

## Phase 6 — Context Menu

**Q15 — Context Menu** (multiple choice)
Ask: "Do you want a right-click context menu on the trigger button?"
Options:
- No
- Yes

→ If yes: ask how many items (max 8), then for each: separator or action (label + command name).

---

## Output Generation

Once all questions are answered, show a brief summary and ask for confirmation before writing files.

### 1. Build the manifest

Assemble all values into a valid `WidgetManifest`. `type` is always `"rich"`. Include `flyout` with the chosen dimensions. If a framework was chosen with `buildSetup === "generate"`, set `entry` to `"dist/index.js"`.

### 2. Generate the entry file(s)

Choose the template based on `styleApproach`:

---

#### Template: `native` (Kleron CSS vars, vanilla JS)

Generate a single `index.js` that:

1. Reads Kleron CSS variables from `window.parent` on load and maps them to local CSS variables:
   ```js
   const hostStyles = window.parent.getComputedStyle(window.parent.document.documentElement)
   const vars = {
     '--kleron-bg':      hostStyles.getPropertyValue('--color-neutral-900').trim() || '#0f0f11',
     '--kleron-surface': hostStyles.getPropertyValue('--color-neutral-800').trim() || '#1a1a1f',
     '--kleron-text':    hostStyles.getPropertyValue('--color-neutral-100').trim() || '#f4f4f5',
     '--kleron-muted':   hostStyles.getPropertyValue('--color-neutral-400').trim() || '#a1a1aa',
     '--kleron-accent':  hostStyles.getPropertyValue('--color-primary-500').trim() || '#6366f1',
     '--kleron-border':  hostStyles.getPropertyValue('--color-neutral-700').trim() || '#3f3f46',
   }
   const style = document.createElement('style')
   style.textContent = `:root { ${Object.entries(vars).map(([k,v]) => `${k}: ${v}`).join('; ')} }
   * { margin: 0; padding: 0; box-sizing: border-box }
   body { background: var(--kleron-bg); color: var(--kleron-text); font-family: system-ui, sans-serif;
          height: 100vh; overflow: auto; }`
   document.head.appendChild(style)
   ```
2. Builds a minimal DOM structure matching the described flyout content.
3. Sets initial `bridge.setData()` with all manifest-referenced data keys.
4. Wires `bridge.onRefresh()` and any `bridge.onCommand()` handlers.
5. If network: includes `fetchData()` async function.

---

#### Template: `vanilla` (plain CSS + JS, no build step)

Generate a single `index.js` that:
- Injects a `<style>` block with hardcoded dark-mode defaults (hex values).
- Builds the flyout DOM in `document.body`.
- Wires all bridge handlers.

---

#### Template: `vue`

**If `buildSetup === "generate"`**, generate four files:

`src/index.js`:
```js
import { createApp } from 'vue'
import App from './App.vue'
const app = createApp(App)
app.provide('bridge', window.bridge)
const el = document.createElement('div')
el.id = 'app'
document.body.appendChild(el)
app.mount('#app')
```

`src/App.vue`:
```vue
<script setup>
import { inject, ref, onMounted } from 'vue'
const bridge = inject('bridge')
// TODO: add reactive data here
onMounted(() => {
  bridge.setData({ /* initial state */ })
  bridge.onRefresh(() => { /* fetch and update */ })
})
</script>
<template>
  <!-- TODO: build your flyout UI here -->
</template>
<style scoped>
/* TODO: your styles here */
</style>
```
Scaffold the template and script based on the user's `description`.

`vite.config.js`:
```js
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
export default defineConfig({
  plugins: [vue()],
  build: {
    lib: {
      entry: 'src/index.js',
      formats: ['iife'],
      name: 'Widget',
      fileName: () => 'index.js'
    },
    outDir: 'dist',
    rollupOptions: { output: { inlineDynamicImports: true } }
  }
})
```

`package.json`:
```json
{
  "name": "<id>",
  "private": true,
  "scripts": { "build": "vite build", "dev": "vite build --watch" },
  "dependencies": { "vue": "^3.5.0" },
  "devDependencies": { "@vitejs/plugin-vue": "^5.0.0", "vite": "^6.0.0" }
}
```

**If `buildSetup === "existing"`**, generate only `src/App.vue` and show the entry pattern.

---

#### Template: `react`

**If `buildSetup === "generate"`**, generate:

`src/index.jsx`:
```jsx
import { createRoot } from 'react-dom/client'
import App from './App'
const el = document.createElement('div')
el.id = 'root'
document.body.appendChild(el)
createRoot(el).render(<App bridge={window.bridge} />)
```

`src/App.jsx` — functional component with `useState`, `useEffect` for fetch and bridge wiring, JSX scaffolded from description.

`vite.config.js`:
```js
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  plugins: [react()],
  build: {
    lib: {
      entry: 'src/index.jsx',
      formats: ['iife'],
      name: 'Widget',
      fileName: () => 'index.js'
    },
    outDir: 'dist',
    rollupOptions: {
      external: [],
      output: { inlineDynamicImports: true }
    }
  }
})
```

`package.json`:
```json
{
  "name": "<id>",
  "private": true,
  "scripts": { "build": "vite build", "dev": "vite build --watch" },
  "dependencies": { "react": "^19.0.0", "react-dom": "^19.0.0" },
  "devDependencies": { "@vitejs/plugin-react": "^4.0.0", "vite": "^6.0.0" }
}
```

**If `buildSetup === "existing"`**, generate only `src/App.jsx`.

---

#### Template: `svelte`

**If `buildSetup === "generate"`**, generate:

`src/index.js`:
```js
import App from './App.svelte'
const el = document.createElement('div')
document.body.appendChild(el)
new App({ target: el, props: { bridge: window.bridge } })  // Svelte 4
// For Svelte 5: mount(App, { target: el, props: { bridge: window.bridge } })
```
Use the appropriate mount style based on `svelteVersion`.

`src/App.svelte` — scaffolded component using:
- Svelte 5: `$props()`, `$state()`, `$effect()`, `onMount`
- Svelte 4: `export let bridge`, `let` declarations, `onMount`

`vite.config.js`:
```js
import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
export default defineConfig({
  plugins: [svelte()],
  build: {
    lib: {
      entry: 'src/index.js',
      formats: ['iife'],
      name: 'Widget',
      fileName: () => 'index.js'
    },
    outDir: 'dist',
    rollupOptions: { output: { inlineDynamicImports: true } }
  }
})
```

`package.json` — with appropriate svelte version (4 or 5).

**If `buildSetup === "existing"`**, generate only `src/App.svelte`.

---

### 3. Write the files

1. `Bash`: `mkdir -p ~/.kleron/widgets/<id>`
2. `Write`: `~/.kleron/widgets/<id>/manifest.json`
3. `Write`: All generated source files to their paths under `~/.kleron/widgets/<id>/`

### 4. Confirm and guide next steps

Tell the user:
- **What was written** — list all files with paths
- **What data keys** the manifest references (so the user knows what to `bridge.setData()`)
- **Build step** (if framework chosen):
  ```bash
  cd ~/.kleron/widgets/<id>
  npm install
  npm run build
  # Kleron loads dist/index.js — rebuild after every change
  # For live iteration: npm run dev (watch mode)
  ```
- **How to reload** — Settings → Widgets → Reload (or restart the app)
- **What to customize** — fetch URLs, component structure, styles

</process>

<notes>
- Ask one question at a time. Never dump all questions at once.
- After collecting everything, show a summary and ask for confirmation before writing any files.
- If the user describes a trigger-only widget with no flyout, redirect them to `/build-aub-thin-widget`.
- The `native` CSS var approach uses `window.parent` because Kleron widgets run as local files in the same Electron renderer process (same origin). This works because it is not cross-origin.
- Kleron is **dark mode only** — generated CSS should always assume a dark background.
- For framework builds: `manifest.entry` points to the **built** output (`dist/index.js`), not the source file.
- The `bridge` global is injected by Kleron before the widget script runs — never import or declare it. However, in framework entry files, pass it as `window.bridge` to your component.
- Lucide icons: users can browse lucide.dev to find names.
- After the wizard, remind the user that the widget docs live at `docs/widgets/README.md` in the Kleron repo for full API reference.

## Installation

To install this skill globally so `/build-aub-rich-widget` is available in any Claude Code session:

```bash
cp docs/widgets/skills/build-aub-rich-widget.md ~/.claude/commands/build-aub-rich-widget.md
```
</notes>
