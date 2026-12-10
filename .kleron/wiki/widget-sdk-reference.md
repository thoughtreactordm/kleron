---
title: Widget SDK reference (apiVersion 3)
created: '2026-12-06T00:00:00.000Z'
updated: '2026-12-10T00:00:00.000Z'
---
# Widget SDK reference (apiVersion 3)

Everything an agent or author needs to build a working Kleron widget: the files, the manifest, the `kleron` API, companion backends & MCP, the UI kit, the live dev loop, one-click install, and the mock host for tests. Read this before writing widget code, and use only the members listed here: there is no other API.

Related: [[spec-widget-sdk-v3]] (the v3 design), [[spec-widget-sdk-inspectors]] (the v2 read-only cards/docs design), `docs/widgets/README.md` (the full guide), `packages/widget-testing/kleron-widget.d.ts` (the types, the source of truth).

## 1. What a widget is

A folder of static files (plus an optional local companion process in `apiVersion: 3`) that Kleron loads into a sandboxed iframe at `kleron-widget://<id>/`. It can show as a bottom-bar gadget (`thin`: a trigger, `rich`: a trigger and a flyout), as a Dockview panel, or both. It talks to Kleron only through `window.kleron`.

- **Global widgets** live in `~/.kleron/widgets/<id>/`. The folder name must equal the manifest `id`.
- **Project-local widgets** live in `<space>/.kleron/widgets/<folder>/` (running as `<folder>--<8-hex-space-key>`). Kleron hash-pins every file in the folder (including companion backend scripts); any edit revokes trust immediately, stops the companion process, cancels active delegates, and withdraws its MCP server until re-trusted.
- A custom widget doesn't run until the user approves its permissions in **Settings → Widgets**. A manifest that later asks for more (or changes `delegate.run.maxTier`, `backend.entry`, `backend.runtime`, or `backend.mcp`) is turned off until approved again. You can't approve for the user: ask them.
- **Install** via **Widgets: Install Widget…** (or **Settings → Widgets → Install Widget…**) from a local folder, `.zip` archive, or git URL (`https://`, `ssh://`, `git@host:owner/repo`), or place the folder manually and run **Widgets: Reload Custom Widgets**.

## 2. Files

```
~/.kleron/widgets/<id>/
  manifest.json    required
  index.html       optional: your own entry document
  app.js           your code (any name; no inline <script>, the CSP blocks it)
  backend.cjs      optional (apiVersion 3): companion backend / MCP entry
  ...              any other assets, served from the same origin
```

With no `index.html`, Kleron wraps `entry` (default `index.js`) in a page that loads the SDK and the UI kit. With your own `index.html`, put these first in `<head>`:

```html
<script src="/__kleron.js"></script>
<link rel="stylesheet" href="/__kleron.css" />
```

Kleron serves three files on every widget origin (and redirects them automatically for linked Vite dev servers in dev mode):

| Path | What |
|---|---|
| `/__kleron.js` | The SDK. Must load before your code. |
| `/__kleron.css` | The UI kit (section 7). |
| `/__kleron.d.ts` | The SDK's TypeScript types. Save it next to TS sources and add `/// <reference path="./kleron-widget.d.ts" />`. |

The CSP allows scripts, styles, fonts and images from the widget's own origin only (`'unsafe-inline'` styles are allowed, inline scripts are not). `fetch` reaches only the hosts in `permissions.network`. Bundle every dependency; CDN scripts are blocked.

## 3. Manifest

`apiVersion` accepts `1`, `2`, or `3` (`3` for new widgets; `1` and `2` widgets continue working unchanged).

```json
{
  "apiVersion": 3,
  "id": "workspace-pulse",
  "name": "Workspace Pulse",
  "author": "you",
  "type": "thin",
  "icon": "i-lucide-activity",
  "surfaces": ["panel"],
  "panel": { "title": "Workspace Pulse", "defaultSlot": "right", "minWidth": 300 },
  "commands": [
    { "id": "refresh-pulse", "title": "Refresh Pulse", "icon": "i-lucide-refresh-cw" }
  ],
  "backend": {
    "entry": "backend.cjs",
    "runtime": "node",
    "mcp": true,
    "restartPolicy": "on-failure"
  },
  "permissions": {
    "model.read": ["kleron.card"],
    "usage.read": true,
    "chat.draft": true,
    "delegate.run": { "maxTier": "cheap", "readOnly": true },
    "backend.process": true
  }
}
```

| Field | Rules |
|---|---|
| `apiVersion` | `3` for new widgets (`1` and `2` remain supported). Required. |
| `id` | `^[a-z][a-z0-9-]*$`, equals the folder name. `clock`, `todo`, `pokemon` are reserved. |
| `name`, `author` | Required, non-empty. |
| `type` | `thin` (trigger only) or `rich` (trigger and flyout). Required even for a panel-only widget. |
| `icon` | An Iconify name, e.g. `i-lucide-package`. Required. |
| `entry` | Relative path, default `index.js`. Ignored when `index.html` exists. |
| `surfaces` | `["gadget"]`, `["panel"]` or both. Default: `["gadget"]`, or both when `panel` is set. |
| `panel` | `{ title?, defaultSlot?: "left"\|"right"\|"bottom", minWidth?, minHeight?, singleton? }`. `singleton: false` (v2+) lets the user open several, each with its own params. |
| `trigger` | Required for a gadget, `{}` at least: `{ label?, badge?, tooltip?, pulse? }`, reading `setData` keys through `{ "bind": "key" }`. A panel-only widget omits it. |
| `action` | Thin only: `{ "type": "bridge-command", "command": "x" }` (reaches `onCommand`) or `{ "type": "shell-open", "url": "https://…" }`. |
| `menu` | Trigger right-click: `[{ "label": "Refresh", "command": "refresh" }, { "separator": true }]`. |
| `commands` | **v3 only.** Palette entries `[{ "id": "sync", "title": "Sync Now", "icon"?: "i-lucide-..." }]`. Shown as `<Widget Name>: <title>`; invoking delivers `id` to `kleron.onCommand(id, cb)`. `id` must match `^[a-z][a-z0-9-]*$` and be unique. |
| `backend` | **v3 only.** Optional companion process (section 6). Requires `permissions["backend.process"]: true`. `{ entry, runtime?: "node"\|"system-node", mcp?: boolean \| { entry?: string }, env?: string[], restartPolicy?: "never"\|"on-failure" }`. |
| `refresh` | `{ "interval": 60000, "onFocus": true }` (interval ≥ 1000 ms) drives `onRefresh`. |
| `flyout` | Rich only: `{ "width": 280, "height"?: number }`. |
| `permissions` | Section 5. Unknown keys fail validation. |

## 4. The `kleron` API

Every `on*` returns a function that removes the listener. Promises reject with an `Error` whose message is `denied`, `not found`, `too large`, `write failed`, `error`, `timeout` (30 s default; longer for `delegate.await` and `backend.call`), or a capability-specific reason (`invalid brand`, `concurrency_limit`, `rate_limited`, etc.).

### Base (v1+) & Project Model (v2+)

| Member | What it does |
|---|---|
| `kleron.widgetId` | The manifest id. |
| `kleron.apiVersion` | `2` or `3` (absent on v1). |
| `kleron.theme` / `onTheme(cb)` | `{ colorMode, vars }`. `onTheme` replays the current theme. The SDK already writes `vars` onto `<html>`. |
| `kleron.setData(obj)` | Merge data the trigger binds read (badge, label, tooltip, pulse). |
| `kleron.createContextCard({ title, summary, content, metadata? })` | Pin a card into chat. |
| `kleron.onRefresh(cb)` | `refresh.interval` ticks and window focus. |
| `kleron.onCommand(command, cb)` | Triggered by a manifest `action`, `menu` item, or v3 `commands` palette entry. |
| `kleron.fs.read(path)` / `write(path, text)` / `list(path?)` | Files in the widget's own data folder (`fs.widget`). 5 MB per file, `list` caps at 1000 entries and sets `.truncated`. |
| `kleron.settings.get(key)` | `settings.read`: `appearance.colorMode`, `theme.name`, `theme.darkSurface`, `editor.fontSize`, `editor.fontFamily`, `editor.tabSize`, `editor.formatOnSave`. |
| `kleron.openExternal(url)` | `shell.openExternal`, http(s) only. |
| `kleron.request(name, args?, timeoutMs?)` | The generic call behind all privileged capabilities. |
| `kleron.log(...args)` | Writes to the widget's dev log (section 8). A no-op outside dev mode. |
| `kleron.space` / `onSpace(cb)` | **v2+:** `{ id, name }` of the project shown, or `null`. Never a path. `onSpace` replays. |
| `kleron.panel.id` / `panel.params` / `panel.onParams(cb)` | **v2+:** The panel showing this frame and its params. `onParams` replays. |
| `kleron.model.types()` / `query(q)` / `get(ref)` / `subscribe(typeId, cb)` | **v2+:** Read-only `kleron.card` (id = `taskId` ULID, `WS1-3` id is `data.workstreamId`) and `kleron.doc` (id = vault-relative name). `data.$body` holds markdown. |
| `kleron.select(ref)` | **v2+:** Pin the record to Kleron's selection and chat context. Resolves `{ record, type }`. |

### Host Agent Capabilities & Companion Backend (v3)

Available only when `"apiVersion": 3`:

| Member | Permission | What it does |
|---|---|---|
| `kleron.usage.get(brand)` | `usage.read` | Returns `ProviderUsageSnapshot \| null` for an `AgentBrand` (`claude`, `cursor`, `ollama`, `openai`, `openrouter`, `vercel-gateway`, `kimi`, `antigravity`, `kiro`). No credentials exposed. |
| `kleron.usage.getAll()` | `usage.read` | Returns `Partial<Record<AgentBrand, ProviderUsageSnapshot>>` of all cached snapshots. |
| `kleron.chat.draft({ prompt, contextCards? })` | `chat.draft` | Opens/focuses chat in the widget's space, prefills the prompt (max 100k chars) and pins up to 20 context cards for the user to review and send. Never auto-sends. |
| `kleron.delegate.run({ prompt, taskClass?, maxTier?, timeoutSeconds? })` | `delegate.run` | Starts a bounded, strictly read-only delegate job (`{ jobId }`) scoped to the widget's space and attributed to `widget:<id>` (visible in Agents panel). `taskClass`: `'read-digest' \| 'search' \| 'writing' \| 'reasoning' \| 'review'`. `maxTier` clamps to `min(requested, manifest, global widgets.delegateMaxTier)`. `timeoutSeconds` defaults to 60 (max 120). Enforces max 2 concurrent jobs and 10 jobs/min per widget. |
| `kleron.delegate.await(jobId)` | `delegate.run` | Waits for the job and resolves `WidgetDelegateResult` (`{ jobId, success, result, model, durationMs, inputTokens?, outputTokens?, costUsd?, error?, stillRunning?, status? }`). |
| `kleron.delegate.status(jobId?)` | `delegate.run` | Returns `WidgetDelegateStatus[]` for one job or all jobs owned by this widget. |
| `kleron.delegate.cancel(jobId)` | `delegate.run` | Cancels a queued or running job owned by this widget. Active jobs are also cancelled automatically when the widget is disabled, unloaded, or revoked. |
| `kleron.backend.call<T>(method, args?, timeoutMs?)` | `backend.process` | Sends a JSON-RPC 2.0 request over stdio to the widget's companion process and resolves `result`. Default timeout 15 s, max 60 s. |
| `kleron.backend.onEvent(event, cb)` | `backend.process` | Listens for server-initiated JSON-RPC notifications (`method` === `event`, payload = `params`) and `backend:status`. |
| `kleron.backend.status()` | `backend.process` | Resolves `{ state: 'stopped' \| 'starting' \| 'running' \| 'crashed', error? }`. |
| `kleron.backend.onStatus(cb)` | `backend.process` | Listens for companion lifecycle transitions; replays the last known status. |

## 5. Permissions & Risk-Tiered Consent

Consent modals and **Settings → Widgets** group permissions into four risk tiers:

| Tier | Keys | Grants |
|---|---|---|
| **1. Read & UI** | `model.read`, `usage.read`, `settings.read`, `chat.draft`, `contextCards` | `model.read`: `["kleron.card", "kleron.doc"]` (read-only). `usage.read`: `kleron.usage.*`. `settings.read`: `kleron.settings.get`. `chat.draft`: `kleron.chat.draft`. `contextCards`: granted by default; set `false` to opt out. |
| **2. Network & Storage** | `network`, `fs.widget`, `shell.openExternal` | `network: ["api.example.com"]`: `https://` / `wss://` in CSP. `fs.widget: true`: `kleron.fs.*`. `shell.openExternal: true`: `kleron.openExternal` and `shell-open`. |
| **3. AI / Spend** | `delegate.run` | `{ maxTier?: "local" \| "cheap" \| "standard", readOnly?: true }`. `maxTier` defaults to `"cheap"` (`"strong"` rejected); `readOnly: false` is rejected in v3.0. Clamped by global setting `widgets.delegateMaxTier`. |
| **4. Local Process** | `backend.process` | `true` (must pair with `manifest.backend`). Shows a high-visibility warning with exact `entry`, `runtime`, `env` allowlist, and whether `mcp` is enabled. Subject to global kill switch `widgets.allowBackends`. |

There is no `model.write` permission (fails validation). Ask for the least you need.

## 6. Companion Backends & MCP (apiVersion 3)

Declare `"backend"` alongside `"permissions": { "backend.process": true }`:

- **Runtime:** `"runtime": "node"` (default) launches via Electron's built-in Node (`ELECTRON_RUN_AS_NODE=1`) with zero external Node requirement. Opt into `"runtime": "system-node"` only when your companion needs native addons or system Node ABI.
- **Confinement & sanitized env:** `backend.entry` (and `backend.mcp.entry`) must be a relative path confined inside the widget folder (symlinks escaping the folder are rejected). The child process never inherits Kleron's full `process.env` or secrets — only minimal OS vars (`PATH`, `HOME`, `TMPDIR`), Kleron-owned vars (`KLERON_WIDGET_ID`, `KLERON_WIDGET_DATA_DIR`, `KLERON_BACKEND_MODE`), and variables explicitly allowlisted in `backend.env`.
- **Dual-channel transport:**
  1. **UI channel (`KLERON_BACKEND_MODE=rpc`, default):** Newline-delimited JSON-RPC 2.0 over stdin/stdout. Requests arrive as `{"jsonrpc":"2.0","id":1,"method":"...","params":{...}}`; reply with `{"jsonrpc":"2.0","id":1,"result":...}` or `{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"..."}}`. Emit UI events as notifications without `id`: `{"jsonrpc":"2.0","method":"my:event","params":{...}}`. Non-JSON stdout and all stderr are captured in `kleron_widget_logs` with `source: "backend"`.
  2. **MCP channel (`backend.mcp: true` or `backend.mcp: { "entry": "mcp.cjs" }`):** Kleron registers a managed stdio MCP server named `widget-<id>` (attributed as `widget:<id>`), spawning either `backend.mcp.entry` or `backend.entry --mcp` with `KLERON_BACKEND_MODE=mcp`. Its tools appear to CLI/ACP agents and delegates under standard approval gates, scoped to the widget's space for project-local widgets, and withdrawn immediately on disable, kill switch, or hash-mismatch revocation.
- **Restart & lifecycle:** `restartPolicy: "on-failure"` applies exponential backoff (capped at 5 consecutive crashes). Users can restart a companion via **Widgets: Restart Widget Backend** or **Settings → Widgets**.

## 7. UI kit (`/__kleron.css`)

Use these classes for controls instead of writing CSS: they match Kleron's own Nuxt UI controls and follow the theme and light/dark mode automatically. The kit is in `@layer kleron`, so your own CSS always wins. For widget-specific layout, use theme variables (`var(--ui-bg)`, `var(--ui-bg-elevated)`, `var(--ui-text)`, `var(--ui-text-muted)`, `var(--ui-border)`, `var(--ui-primary)`, `var(--ui-error)`, `var(--radius-md)`, `var(--text-xs)`, `var(--font-sans)` ...). Never hard-code colours.

| Component | Classes |
|---|---|
| Button | `k-btn` + variant `k-outline`, `k-soft`, `k-subtle`, `k-ghost`, `k-link` (solid by default) + colour `k-secondary`, `k-success`, `k-info`, `k-warning`, `k-error`, `k-neutral` (primary by default) + size `k-xs`, `k-lg`, `k-square` (icon only). `disabled` or `aria-disabled="true"` dims it. |
| Badge | `k-badge` + the same variants and colours, sizes `k-sm`, `k-lg`. |
| Fields | `k-input`, `k-select`, `k-textarea` (+ `k-xs`), `k-checkbox`. Wrap a label and control in `k-field` with `k-label`, and a `k-field-help` or `k-field-error` line. `aria-invalid="true"` shows the error ring. |
| Table | `<div class="k-table-wrap"><table class="k-table">`. `k-compact` tightens rows, `k-table-hover` highlights rows on hover, `tr[aria-selected="true"]` marks the selected row, `td.k-table-empty` is a "nothing here" row. |
| Empty state | `k-empty` (+ `k-outline` for a border) holding `k-empty-icon`, `k-empty-title`, `k-empty-description`, `k-empty-actions`. |
| Layout | `k-card` with `k-card-header`, `k-card-body`, `k-card-footer`; `k-stack` (column), `k-row` (row); `k-separator`; text `k-muted`, `k-dimmed`, `k-highlighted`. |

## 8. Dev loop: live reload, Vite HMR & unified logs

Turn on **Settings → Widgets → Widget dev mode** (or the palette's *Widgets: Toggle Widget Dev Mode*). While it is on:

- **Link a dev widget in situ** via **Widgets: Link Dev Widget…** (and remove via **Widgets: Unlink Dev Widget…**):
  - **Watched build folder (`dist/`):** point at any local folder containing `manifest.json` — Kleron watches it and auto-reloads frames on rebuild without copying into `~/.kleron/widgets/`.
  - **Vite dev server (HMR):** point at a local `manifest.json` plus a loopback URL (`http://localhost:<port>` or `http://127.0.0.1:<port>`). Kleron loads the iframe from Vite for instant HMR while redirecting `/__kleron.js`, `/__kleron.css`, and `/__kleron.d.ts` automatically and keeping origin-checked `postMessage` intact. Production CSP is never relaxed.
- **Unified dev logs:** Kleron records iframe console output/errors (`source: "ui"`) and companion backend stdout/stderr/lifecycle events (`source: "backend"`). `kleron.log(...)` writes to the same log.
- **Agent tools:**
  - **`kleron_widget_reload({ id })`**: reloads the widget after editing files (re-reading a changed `manifest.json` first) and reports what it logged in the first 1.5 s.
  - **`kleron_widget_logs({ id, level?, source?, limit?, clear? })`**: returns the unified log, oldest first. Filter by `level` (`"error"`, `"warning"`, `"all"`) and `source` (`"ui"`, `"backend"`, `"all"`).

## 9. Testing widget logic: `@kleron/widget-testing`

`packages/widget-testing` in the Kleron repo is a mock host matching the real SDK (`apiVersion: 1 | 2 | 3`, default `3`). Keep logic in pure modules that read `kleron` and test them with Vitest:

```ts
import { createMockHost } from '@kleron/widget-testing'
import { loadPulseSnapshot, runPulseDigest } from '../logic.js'

it('loads usage + companion notes and runs a read-only delegate', async () => {
  const host = createMockHost({
    permissions: {
      'model.read': ['kleron.card'],
      'usage.read': true,
      'chat.draft': true,
      'delegate.run': { maxTier: 'cheap', readOnly: true },
      'backend.process': true
    },
    model: {
      types: [{ id: 'kleron.card', idField: 'taskId' }],
      records: { 'kleron.card': [{ taskId: 'c1', title: 'Ship v3', status: 'in-progress' }] }
    },
    delegate: { handler: () => '1 card in progress' },
    backend: { handlers: { 'pulse.snapshot': () => ({ notes: [] }) } }
  })
  const undo = host.install()
  try {
    const snap = await loadPulseSnapshot()
    const digest = await runPulseDigest(snap)
    expect(digest.result).toBe('1 card in progress')
  } finally {
    undo()
  }
})
```

- **Options:** `widgetId`, `apiVersion` (`1 | 2 | 3`), `permissions`, `model: { types, records }`, `files`, `settings`, `usage`, `delegate: { globalMaxTier?, handler?, defaultResult? }`, `backend: { status?, handlers?, handler? }`, `space`, `panel`, `theme`, `devMode`.
- **Recorded outputs:** `data`, `contextCards`, `selections`, `openedUrls`, `chatDrafts`, `delegateRuns`, `delegateCancelled`, `backendCalls`, `calls`, `logs`, `files`, `subscriptions`, `records(typeId)`.
- **Host drivers:** `refresh()`, `command(name)` / `triggerCommand(id)`, `setTheme`, `setSpace`, `setParams`, `putRecord`, `deleteRecord`, `emitModelChange`, `setUsage(brand, snapshot)`, `emitBackendEvent(event, payload)`, `setBackendStatus(status)`, `await host.flush()`.

## 10. Worked examples

- **`docs/widgets/examples/workspace-pulse/`** (`apiVersion: 3`): full reference widget demonstrating `commands`, `model.read`, `usage.read`, `chat.draft`, bounded read-only `delegate.run`, a dual-channel zero-dependency Node companion (`backend.cjs` speaking stdio JSON-RPC + `--mcp` MCP server), and Vitest tests against `@kleron/widget-testing`.
- **`docs/widgets/examples/card-status/`** (`apiVersion: 2`): lightweight read-only panel counting kanban cards per status, pinning cards to chat, and redrawing on board changes.

## 11. Checklist

- `manifest.json` has `"apiVersion": 3`, the id equals the folder, `type` and `icon` are set.
- `index.html` loads `/__kleron.js` then `/__kleron.css` in `<head>`; code is in its own file (no inline `<script>`).
- Only members from section 4; each privileged call has its manifest permission.
- Companion backends declare `permissions["backend.process"]: true`, confine `backend.entry` inside the widget folder, and speak newline-delimited JSON-RPC 2.0 (plus `--mcp` / `KLERON_BACKEND_MODE=mcp` if `mcp` is enabled).
- Controls use `/__kleron.css` classes; custom CSS uses theme variables, no hard-coded hex colours.
- Listeners are cleaned up when no longer needed.
- Unit tests pass against `@kleron/widget-testing`, `kleron_widget_reload` reports no errors, and `kleron_widget_logs({ id, level: "error" })` is empty.
