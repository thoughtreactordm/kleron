---
title: Panel Widgets API Design
created: '2026-09-03T15:05:00.000Z'
updated: '2026-09-03T15:05:00.000Z'
---
# Panel Widgets API Design

> **Status:** spike output (2026-09-03). Emitted by spike `01KV8HQHEPKTCXTA004M8YQJJT` (WS3-1). **No runtime code change** — this doc + the follow-on WS3 cards are the deliverable. Context: [[pre-1-0-backlog-triage]] (Item 17), workstream **WS3 Panel Widgets API**.

## Thesis

Today's widgets are **status-bar gadgets**: a Pinia registry, three trusted Vue builtins, and optional `~/.kleron/widgets/` folders loaded into `srcdoc` iframes (`sandbox="allow-scripts"`) that talk to the host via `postMessage(..., '*')`. That is an AllUrBase-era flyout system. It is **not** a panel system.

WS3 extends that runtime into **Kleron Widgets**: the same manifest + entry folder can also **dock in Dockview as a first-class panel**, using one generic `widgetPanel` component (the Dynamic Timer / Artifact pattern), a capability-gated bridge, and a privileged `kleron-widget://` origin. Gadgets stay. Panels are opt-in per manifest. External code is untrusted; builtins stay in-process Vue.

**Clean break** on old widgets (triage Item 17). No AllUrBase global, no adapter for manifests missing `apiVersion: 1`. The workstream blurb in `.kleron/workstreams.json` still says "back-compat"; the card and this note override it.

```mermaid
flowchart LR
  subgraph disk ["~/.kleron/widgets/id/"]
    M[manifest.json]
    E[entry html/js]
  end
  subgraph mainProc [Main]
    D[widgets:discover]
    P["kleron-widget://"]
    C[capability dispatcher]
  end
  subgraph renderer [Renderer]
    R[useWidgetStore registry]
    G[WidgetHost / WidgetSlot]
    W[widgetPanel]
  end
  M --> D --> R
  E --> P
  R -->|"gadget"| G
  R -->|"panel"| W
  W -->|iframe src| P
  G -.->|reparent iframe| W
  W <-->|"postMessage, origin-checked"| C
  G <--> C
```

---

## Current state (file-anchored)

| Layer | Where | What it actually is |
|---|---|---|
| Manifest + bridge types | `src/shared/widgets.ts:1-80` | `thin \| rich`, trigger/badge/flyout, `permissions.network` + `shell.openExternal`, `widget:*` / `host:*` messages |
| Discovery | `src/main/ipc/widgetHandlers.ts:10-45` | Scans `~/.kleron/widgets/<dir>/manifest.json` + entry (`index.js` default). Requires `author`. No `apiVersion`, no id-vs-folder check, no CSP |
| Registry | `src/renderer/src/stores/widgets.ts:65-276` | App-scoped Pinia store. Builtins via `register()`; externals via `registerExternal()` → hidden/full iframe + `srcdoc` |
| Bridge HTML | `stores/widgets.ts:34-62` | Injects a `bridge` global; `postMessage(..., '*')`; no origin check |
| Builtins | `src/renderer/src/widgets/` | Clock (thin), Todo (rich + `useTodoWidgetStore`), Pokemon (rich flyout). `author: 'Kleron'` already |
| Gadget chrome | `WidgetHost.vue` + `WidgetSlot.vue` | Bottom bar (`BottomBar.vue:74`). Rich externals **reparent** the iframe into the popover |
| Settings | `SettingsWidgets.vue` | Enable toggles; copy already says `~/.kleron/widgets/` |
| Dockview | `PanelHost.vue:42-64` | **Build-time** Vue `components: { chatPanel, … }`. `api.addPanel({ component: kind + 'Panel' })` |
| Panel catalog | `src/shared/panels.ts:82` `PANEL_METADATA` | Static. Command palette seeds (`commands.ts:168`) and add-tab menu (`PanelTabAdd.vue:70-90`) iterate it |
| Layout restore | `layout.ts:606-608` `referencesUnknownPanel` | **Discards the whole layout** if any panel id's `panelKind()` is missing from `PANEL_METADATA` |
| Panel ids | `src/shared/panelId.ts:33-39` | Special-cases only `chat:<conversationId>`. `widget:todo` would currently kind as `widget:todo` and fail restore |
| Closest analog | `PanelTabAdd.vue:151-170` Dynamic Timers | One registered component (`dynamicTimerPanel`), runtime ids `timer-${id}`, `params.timerId` — but those ids are **not** in `PANEL_METADATA`, so they are a restore footgun widgets must not copy |
| Sandbox analog | Artifacts WS14 | `kleron-artifact://` + partitioned `WebContentsView` (`artifactProtocol.ts`, `PreviewSessionManager.ts:952-965`). Right isolation, wrong weight for a status-bar gadget |
| Host `window.kleron` | `src/preload/index.ts:1144-1152` | Already taken: `{ preview }`. Widget iframes must **never** receive this preload |

There are **zero** widget unit tests.

---

## Q1 — Full-panel dockable widgets vs sidebar/flyout gadgets

**What "dock natively" means:** a panel-capable widget is indistinguishable from a built-in panel in the surfaces users already use — add-tab menu, command palette, layout persistence, tab drag, close, Agent Mode / Editor Mode capability policy. The one exception is pop-out: a widget panel stays docked, because a second window would need a second widget instance (0.26.1 hardening). It is **not** a flyout that happens to be large, and it is **not** a BrowserView floating over Dockview.

**Both surfaces survive.** The bottom-bar gadget is the right UI for a clock and a todo badge. Forcing every widget into a Dockview tile would spam the layout. A widget declares which surfaces it offers:

| Surface | Chrome | Who |
|---|---|---|
| `gadget` | Bottom-bar trigger; `rich` opens a flyout | Default for `type: 'thin'`. Today's WidgetSlot |
| `panel` | Dockview tile via generic `widgetPanel` | Opt-in via a `panel` block in the manifest |

A widget may offer **both**. Todo is the proving builtin: badge in the bar, full list as a panel. Clock stays gadget-only (a clock tile is noise). Pokemon stays gadget-only (demo flyout).

**Gadget click when the panel is already open:** focus/activate that Dockview panel; do not open a second flyout. The iframe has one DOM parent (see Q8).

**Fallback:** if we ever need "sidebar gadgets" (a dedicated widgets rail), that is a new surface and a new card. Not v1.

---

## Q2 — Manifest extensions for panel registration (`panelDef`?)

**Do not call it `panelDef`.** `PanelDef` in `src/shared/panels.ts:59-67` includes a Vue `component` reference and is not safe to share. Widget manifests live in JSON on disk.

Additive fields on `WidgetManifest` (`src/shared/widgets.ts`). Existing fields stay; `type` keeps meaning **gadget chrome** (`thin` = trigger only, `rich` = flyout), not "is a panel".

```ts
apiVersion: 1                         // required for external; builtins are in-process and exempt

surfaces?: Array<'gadget' | 'panel'>  // default: ['gadget']
                                      // if `panel` block present and surfaces omitted → ['gadget','panel']

panel?: {
  title?: string                      // default: manifest.name
  defaultSlot?: 'left' | 'right' | 'bottom'  // default: 'right'
  minWidth?: number
  minHeight?: number
  singleton?: boolean                 // default: true
  // multiInstance is deferred (see Q8). v1 = one panel per widget id.
}

permissions?: {
  network?: string[]                  // existing — CSP connect-src / img-src allowlist
  'shell.openExternal'?: boolean      // existing
  'contextCards'?: boolean            // default true for v1 (already shipped)
  'fs.widget'?: boolean               // own data dir only
  'settings.read'?: boolean           // allowlisted non-sensitive keys
}
```

**Rejected alternatives**

- A third `type: 'panel'` — collides with thin/rich chrome and cannot express "badge + panel".
- Dynamically inserting every widget into `PANEL_METADATA` as its own kind — explodes command seeds (`Focus Widget Panel` spam for gadgets) and forces `PanelHost` to grow a component per widget.
- Reusing Artifact's `addInstancePanel('artifact', { extraParams })` numeric ids (`widget-2`) — restore cannot recover which widget it was without params, and `referencesUnknownPanel` only looks at ids.

**Panel id scheme (locks Q8 + layout restore):**

```
widget:<widgetId>          → parsePanelId kind = 'widget', widgetId = <widgetId>
```

Extend `parsePanelId` the same way `chat:` was extended (`panelId.ts:33-37`). Add a **single** `PANEL_METADATA.widget` entry (`id: 'widget'`, `multiInstance: true` only so the kind is legal; v1 still uses stable `widget:<id>` ids, not `widget-2`). Then `component: kind + 'Panel'` → `widgetPanel`, and `referencesUnknownPanel` stays green.

Widget ids: `^[a-z][a-z0-9-]*$`, no colons (colon is the delimiter), must equal the folder name.

**Command palette / add-tab:** do **not** seed from `PANEL_METADATA.widget` (`Focus Widget Panel` is meaningless). Seed per enabled panel-capable widget, the way `PanelTabAdd.vue:77-86` already appends Dynamic Timers as a third menu group.

---

## Q3 — Per-widget store vs shared store

**Keep one shared registry.** `useWidgetStore` (`stores/widgets.ts:65-70`) is already documented as app-scoped on purpose: discovery is global, thin iframes live on `document.body`, and tearing it down on project switch would destroy gadgets. Rename in docs/comments to **Kleron Widgets registry**; keep the Pinia id `widgets` (settings key `widgets.enabled` already ships).

| State | Where |
|---|---|
| Registry (manifest, status, source, iframe handle, grants) | Shared `useWidgetStore` |
| Builtin domain state | Dedicated Pinia as today (`useTodoWidgetStore`). Trusted Vue, project-reset rules stay with that store |
| External widget data | `WidgetInstance.data` bag, updated via `kleron.setData`. Optional persist: `~/.kleron/widgets/<id>/data/state.json` when `permissions['fs.widget']` |
| Panel instance | Dockview params `{ widgetId }`. **No per-widget Pinia store** for externals |

**Do not** generate a Pinia store per discovered widget. **Do not** put widget payload in the layout snapshot.

**Fallback:** if a builtin grows into a real panel with heavy state (Todo already did), it keeps its own store and the registry only holds the manifest + surfaces.

---

## Q4 — Sandbox model

### Rejected

| Option | Why not |
|---|---|
| **Shadow DOM** | Style isolation only. Untrusted JS in the renderer origin is a full XSS. |
| **WebContentsView / BrowserView per widget** | Correct isolation (Artifacts/Preview already do this: partitioned session, no preload, `sandbox: true`). Wrong **weight** and wrong **geometry**: Preview already has a macOS off-screen bug (WS9-2, `PreviewPanel` `reportBounds`), and a status-bar gadget cannot be an OS view. Two hosts (iframe for gadget, WCV for panel) of the same widget is two JS heaps plus sync. |
| **Keep `srcdoc` + `allow-scripts` only** | Opaque origin, `postMessage` to `'*'` (`stores/widgets.ts:39-52, 185`), no CSP, no durable origin for `allow-same-origin` storage, network unrestricted. Fine for a toy; not an API. |

### Recommended: one iframe host, privileged origin

All **external** widgets — gadget and panel — are one sandboxed iframe whose `src` is `kleron-widget://<id>/` (clone `artifactProtocol.ts`, **not** `srcdoc`).

Iframe flags:

```
sandbox="allow-scripts allow-same-origin"
```

`allow-same-origin` is relative to the **widget** origin (`kleron-widget://<id>`), not the shell. The parent is still cross-origin (`app://` / vite). This is the combination that lets the widget use its own origin storage while remaining unable to touch `window.parent` DOM or `window.kleron.preview`.

Protocol (main, default session — widgets are not Artifact partitions):

- Register `kleron-widget` as privileged `standard + secure + supportFetchAPI + corsEnabled` before `app.whenReady()` (same constraint as `registerArtifactScheme`).
- Handler confines reads to `~/.kleron/widgets/<id>/`. Path traversal → 400.
- Serves `Content-Security-Policy` derived from the manifest (see Q5).
- Injects `/__kleron.js` (the SDK). Widget HTML does not ship the bridge.

**Builtins never enter this sandbox.** They are trusted Vue. `WidgetPanel.vue` renders `flyoutComponent` full-bleed for builtins; it hosts the iframe only for `source === 'external'`.

**Thin gadgets** still mount a 0×0 iframe (or a disconnected iframe held in the registry) so their JS can `setData` for the badge; opening the panel **reparents** that same iframe into the panel body (today's flyout trick, `WidgetSlot.vue:105-116`).

**Escalate later, don't start there:** if a widget needs CDP / screenshot-to-agent, that is an Artifact, not a Widget. Do not share `PreviewSessionManager` with WS3.

---

## Q5 — Capability bridge surface

Deny by default. Every iframe → host message is `{ type, widgetId, requestId, name, args }`. The **renderer** only forwards; **main** authorizes and executes. The iframe never gets Node, never gets the app preload, never gets `window.kleron.preview`.

### v1 allowlist

| Capability | Manifest key | Behavior |
|---|---|---|
| `setData` | (always) | Badge/trigger bindings. Stays renderer-side; not a privilege. (`getData` exists only on the builtin in-process API; the iframe SDK never shipped it.) |
| `onRefresh` / `onCommand` | (always) | Host → widget. Existing |
| `theme` | (always) | Host pushes `WidgetTheme` (`{ colorMode, vars }`) on `widget:ready` and every repaint: concrete values for every `--kleron-*` token and every `bridge.css` alias (`--ui-bg`, `--ui-primary`, `--radius-md`, …), resolved in `theme/widgetTheme.ts`. The SDK writes `vars` + `color-scheme` + a `dark`/`light` class onto the widget's `<html>`; `kleron.theme` / `onTheme(cb)` (replays) for JS consumers. Widgets must not scrape parent CSS |
| `contextCards` | `permissions['contextCards']` (default **true**) | Existing `widget:createContextCard` → `useContextCardsStore`. The widget→chat contract |
| `shell.openExternal` | `permissions['shell.openExternal']` | Existing. **http(s) only** in main (`widgetHandlers.ts:42-44` currently forwards any string) |
| `fs.widget` | `permissions['fs.widget']` | Read/write/list confined to `~/.kleron/widgets/<id>/data/`. Implemented in main, like ArtifactStoreService. Read and write cap a file at 5 MB (`too large`); `fs.list` returns at most 1000 entries and flags a cut-short result: the resolved array carries `truncated: true` |
| `settings.read` | `permissions['settings.read']` | Read-only. Allowlist (`WIDGET_SAFE_SETTINGS_KEYS`): `appearance.colorMode`, `theme.name`, `theme.darkSurface`, `editor.fontSize`, `editor.fontFamily`, `editor.tabSize`, `editor.formatOnSave`. The `appearance.primaryColor` / `secondaryColor` keys this row once listed were replaced by the theme-token layer. **No secrets, no MCP, no paths** |
| `network` | `permissions.network` | CSP `connect-src` / `img-src` on the protocol response. Empty = no remote. Not a bridge method |

### Explicitly out of v1 (confused-deputy)

| Capability | Why cut |
|---|---|
| **MCP pass-through** | A widget that can `kleron_kanban_delete_card` is an agent with a UI. Hard no. Revisit as its own card if a real third-party needs it |
| **`fs.project`** | Project-root reads from untrusted JS. Possible later with the same path-confinement as core tools; not in the first loader |
| **settings write** | Use Settings UI / `kleron_change_settings`. Widgets don't set theme |
| **layout / `addPanel`** | The host docks the widget; the widget does not spawn panels |
| **terminal / pty** | No |

Grants are the manifest permissions. Settings → Widgets does not list them yet; there is no first-run modal in v1 (the enable toggle is the consent). Runtime: unknown `name` → error reply, never throw into the iframe.

### Bridge SDK (iframe global `kleron`)

The host already owns `window.kleron = { preview }` in the **renderer** (`preload/index.ts:1144-1152`). The iframe global of the same name is a **different JS world** and must stay that way — do not inject the preload `kleron` object into the widget.

```js
// served as kleron-widget://<id>/__kleron.js  (pseudocode)
const ORIGIN = location.origin
const parentOrigin = /* injected at wrap time, e.g. app:// or http://localhost:5173 */

const kleron = {
  widgetId: ID,
  setData(data) { send('setData', data) },
  onRefresh(cb) { ... },
  onCommand(cmd, cb) { ... },
  onTheme(cb) { ... },
  async request(name, args) { /* requestId + Promise */ },
  createContextCard(payload) { return kleron.request('contextCards.create', payload) },
  fs: {
    read: (rel) => kleron.request('fs.read', { path: rel }),
    write: (rel, text) => kleron.request('fs.write', { path: rel, text }),
    list: (rel) => kleron.request('fs.list', { path: rel })
  },
  settings: {
    get: (key) => kleron.request('settings.get', { key })
  }
}
window.kleron = kleron
```

Host listener: drop messages whose `event.source` is not the iframe and whose `event.origin` is not `kleron-widget://<id>`. **No `'*'`**.

### Trust boundary

Two checks, one in each process, and each trusts something the other proves:

- **Renderer** (`stores/widgets.ts`): a message counts only when `event.source` is the widget's own iframe, `event.origin` is `kleron-widget://<id>`, and `msg.widgetId` equals that id. It then forwards `{ widgetId, name, args }` over `widgets:call`, with the id it bound to the iframe, not one read from the message.
- **Main** (`widgetCapabilities.ts`): re-derives the grants from its own registry (`widgetRegistry.grantsFor(widgetId)`, built from the manifests discovery accepted) and confines every path to that widget's data jail. It never takes a grant from the renderer, but it **trusts the renderer-supplied `widgetId`**: `widgets:call` carries no proof of which iframe asked.

So a widget can only act as itself as long as the renderer's checks hold. Code running in the renderer itself (a compromised app renderer, not a widget) could name any registered widget and use that widget's grants. That is inside the app's trust boundary already, so v1 accepts it; binding the call to the requesting frame in main is the fix if the renderer ever stops being trusted.

---

## Q6 — Rebrand surface area (clean break)

The live widget stack is already mostly named Kleron (`author: 'Kleron'`, `~/.kleron/widgets/`, IPC `widgets:*`). AllUrBase survives in **archives**, the WS3 workstream blurb, and the *idea* of the API — not in the iframe global (`window.kleron` since WS3-3; the builder skills were renamed `build-kleron-*` in 0.26.1).

**Clean break, not a migrator.**

| Surface | Action |
|---|---|
| Injected SDK | Rename `bridge` → `kleron`. No `bridge` alias |
| Manifest | Require `apiVersion: 1` on **external** widgets. Missing / other → skip + Settings reason + console warn |
| IPC channels | Keep `widgets:*` (already Kleron). Do not rename in this workstream |
| Preload | Keep `window.api.widgetsDiscover` / `widgetsOpenExternal`. Optionally add `window.kleron.widgets` as an alias **in the renderer only** (WS3-2, low priority). Never expose it to the iframe |
| Dirs | Keep `~/.kleron/widgets/` |
| Settings copy | "Kleron Widgets"; "Custom" section already points at the dir |
| Builtins | Stay; they are already `author: 'Kleron'` |
| Docs | This note + follow-on cards. Do **not** rewrite `docs/_archive/**` |
| Workstream blurb | Update "back-compat for existing widgets" → "clean break; `apiVersion: 1` required" |

No conversion of AllUrBase `window.allurbase` widgets. Folder-drop of an old manifest simply does not load.

---

## Q7 — Local-install loader scope

**v1 = filesystem scan + validate + reload.** npm, zip, marketplace: later. Design the folder so a future zip extract *is* an install.

```
~/.kleron/widgets/
  <id>/                 # must equal manifest.id
    manifest.json
    index.html          # preferred for panel widgets
    index.js            # allowed; protocol wraps it the way srcdoc does today
    assets/
    data/               # fs.widget jail; created on demand; gitignored-by-convention (user home, not repo)
```

Discovery (`widgetHandlers.ts`) grows:

1. Skip non-directories.
2. Parse `manifest.json`; on failure record `{ id: folder, error }` (surface in Settings, don't swallow).
3. Reject unless `apiVersion === 1`, `author` string, `id === folder`, `id` matches `^[a-z][a-z0-9-]*$`, `entry` exists inside the folder (no `..`).
4. Reject unknown permission keys (forward-compat: ignore with warn, or fail closed — **fail closed**).
5. Do not `eval` widget code in main. Main only reads bytes and serves them.

**Roots:** user dir only in v1. Project-local `<project>/.kleron/widgets/` is deferred — the registry is app-scoped (`stores/widgets.ts:65-70`) and project widgets would need a project-switch reload the store currently refuses.

**Reload:** new IPC `widgets:reload` + Settings button. No chokidar in v1.

**Collision:** if a discovered `id` matches a builtin, skip the external and report the collision. Builtins win.

---

## Q8 — Dynamic Dockview component registration

Dockview-vue resolves `component` strings from the Vue `components` map on `PanelHost.vue:42-64`. There is no supported runtime `registerComponent`. Remounting `DockviewVue` to add a widget would reset layout. Per-widget codegen at build time cannot see `~/.kleron/widgets/`.

**One generic component, registered once:** `widgetPanel` → `WidgetPanel.vue`.

This is the Dynamic Timer pattern (`dynamicTimerPanel` + `params.timerId`) done **correctly**: the kind exists in `PANEL_METADATA` so restore doesn't wipe the layout (`layout.ts:606-608`).

```
PanelHost.components.widgetPanel = WidgetPanel
api.addPanel({
  id: 'widget:todo',
  component: 'widgetPanel',
  title: 'Todo',
  params: { widgetId: 'todo' }
})
```

`WidgetPanel.vue`:

- Builtin + `flyoutComponent` → render that Vue component full size (TodoFlyout without popover chrome).
- External → attach/reparent the registry iframe (`height/width 100%`).
- Unknown / disabled widget → empty state, same as `DynamicTimerPanel.vue:20-25` ("Timer not found"). **Do not** invalidate the whole layout.

**One runtime instance per widget id.** Opening the panel reparents the iframe out of the flyout (and out of the hidden 0×0 mount). Closing the panel reparents it back to the hidden mount so the badge keeps updating. Two simultaneous DOM parents are impossible; do not clone the iframe (two JS heaps, split `setData`).

**v1 singleton only.** `panel.multiInstance` is reserved in the type and ignored. Numeric `widget-2` ids would collide with `parsePanelId`'s `replace(/-\d+$/, '')` unless we stay on the `widget:` colon form.

**Fallback:** if Dockview-vue later grows runtime registration, we still keep one wrapper — N iframe components would N-copy the sandbox/bridge.

---

## Manifest schema (v1) — full sketch

```ts
export const WIDGET_API_VERSION = 1 as const
export type WidgetSurface = 'gadget' | 'panel'
export type WidgetType = 'thin' | 'rich'   // gadget chrome; unchanged

export interface WidgetPanelConfig {
  title?: string
  defaultSlot?: 'left' | 'right' | 'bottom'
  minWidth?: number
  minHeight?: number
  singleton?: boolean          // default true; v1 ignores false
}

export interface WidgetPermissions {
  network?: string[]
  'shell.openExternal'?: boolean
  'contextCards'?: boolean     // default true
  'fs.widget'?: boolean
  'settings.read'?: boolean
}

export interface WidgetManifest {
  apiVersion: typeof WIDGET_API_VERSION  // required external; builtins omit
  id: string                             // ^[a-z][a-z0-9-]*$ === folder
  name: string
  author: string
  url?: string
  type: WidgetType
  icon: string
  entry?: string                         // default index.js; index.html ok
  surfaces?: WidgetSurface[]
  trigger: WidgetTriggerConfig           // existing
  action?: { type: 'bridge-command' | 'shell-open'; command?: string; url?: string }
  menu?: WidgetMenuItem[]
  permissions?: WidgetPermissions
  refresh?: { interval?: number; onFocus?: boolean }
  flyout?: { width?: number; height?: number }
  panel?: WidgetPanelConfig
}
```

**Non-conflict check:** no existing field changes meaning. `type`, `trigger`, `flyout`, `permissions.network`, `permissions['shell.openExternal']` keep today's semantics. New fields are optional except `apiVersion` on externals.

Example — Todo as gadget + panel (builtin, so no `apiVersion`):

```json
{
  "id": "todo",
  "name": "Todo",
  "author": "Kleron",
  "type": "rich",
  "icon": "i-lucide-list-todo",
  "surfaces": ["gadget", "panel"],
  "panel": { "defaultSlot": "right", "minWidth": 280 }
}
```

Example — external panel widget:

```json
{
  "apiVersion": 1,
  "id": "standup",
  "name": "Standup",
  "author": "you",
  "type": "rich",
  "icon": "i-lucide-mic",
  "entry": "index.html",
  "surfaces": ["panel"],
  "permissions": { "fs.widget": true, "contextCards": true },
  "panel": { "defaultSlot": "right", "minWidth": 320 }
}
```

---

## Sandbox + bridge (host pseudocode)

```ts
// main: widgetProtocol.ts  (mirrors artifactProtocol.ts)
protocol.registerSchemesAsPrivileged([{
  scheme: 'kleron-widget',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
}])

protocol.handle('kleron-widget', (req) => {
  const id = new URL(req.url).hostname
  const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\//, '') || 'index.html'
  if (rel === '__kleron.js') return js(sdkSource(id))
  const bytes = readWidgetFile(id, rel)           // jail: ~/.kleron/widgets/<id>/
  if (!bytes) return text(404, 'Not found')
  return new Response(bytes, {
    headers: {
      'content-type': mime(rel),
      'content-security-policy': cspFor(id),      // default-src 'self'; connect-src from permissions.network
      'cache-control': 'no-store'
    }
  })
})

// main: capability dispatcher
ipcMain.handle('widgets:call', async (_e, { widgetId, name, args }) => {
  const grant = grants.get(widgetId)
  if (!grant?.has(name)) return { ok: false, error: 'denied' }
  switch (name) {
    case 'fs.read':  return { ok: true, data: readJailed(widgetId, args.path) }
    case 'fs.write': return { ok: true, data: writeJailed(widgetId, args.path, args.text) }
    case 'settings.get':
      if (!SAFE_SETTINGS.has(args.key)) return { ok: false, error: 'denied' }
      return { ok: true, data: settings.get(args.key) }
    case 'shell.openExternal':
      if (!/^https?:/i.test(args.url)) return { ok: false, error: 'denied' }
      await shell.openExternal(args.url)
      return { ok: true }
    default: return { ok: false, error: 'unknown' }
  }
})
```

Renderer still creates the iframe (gadgets must live in the renderer tree). It sets `iframe.src = 'kleron-widget://' + id + '/'` instead of `srcdoc`, and forwards `kleron.request` over IPC.

---

## Install / registration approach

Startup (`App.vue:346-347` today):

1. `registerBuiltinWidgets()` — unchanged, trusted Vue.
2. `widgets:discover` — validated scan (Q7).
3. For each external: create iframe (`kleron-widget://<id>/`), register in the store.
4. For each widget with `panel` surface: nothing Dockview-side until the user opens it (lazy). Palette/add-tab read the registry.

Opening a panel:

1. If `api.getPanel('widget:' + id)` exists → `focus()`.
2. Else `addPanel({ id: 'widget:' + id, component: 'widgetPanel', params: { widgetId: id }, title })` using `panel.defaultSlot`.
3. `WidgetPanel` reparents the iframe in.

Disable in Settings: hide gadget; if the panel is open, show the empty state (do not yank Dockview tiles out from under a saved layout).

---

## Follow-on WS3 card breakdown

Dependency order (`→` = blocks). Spike is **WS3-1**.

| # | Card | Scope (one line) | Effort | dependsOn |
|---|---|---|---|---|
| 2 | Rebrand + builtin contract | `apiVersion: 1`, iframe SDK `kleron` (drop `bridge`), Settings copy, skip unsigned externals; builtins keep loading | low | spike |
| 3 | Sandbox + capability bridge | `kleron-widget://` protocol, origin-checked postMessage, main dispatcher (`fs.widget`, `settings.read`, https-only `openExternal`), CSP from `permissions.network` | high | 2 |
| 4 | Manifest `panel` + panel id | Additive schema; `PANEL_METADATA.widget`; `parsePanelId` `widget:` prefix; catalog helper; **no Vue panel yet** | medium | 3 |
| 5 | `WidgetPanel` + Dockview wiring | Register `widgetPanel` once; open/focus `widget:<id>`; reparent iframe; builtin flyout full-bleed; add-tab + palette seeds | high | 4 |
| 6 | Local-install loader | Fail-closed validation, collision with builtins, `widgets:reload`, Settings error list + Reload. No npm/zip | medium | 3 |
| 7 | Tests | Manifest parse/reject, jailed fs, origin/capability deny, `parsePanelId`, `referencesUnknownPanel` + `widget:todo` | medium | 5, 6 |

**Critical path:** 2 → 3 → 4 → 5. Card 6 parallelizes off 3. Card 7 last.

**File overlap (serialize these; do not parallel):**

- `src/shared/widgets.ts` — 2, 3, 4
- `src/main/ipc/widgetHandlers.ts` — 3, 6
- `src/renderer/src/stores/widgets.ts` — 2, 3, 5, 6
- `src/shared/panels.ts` + `src/shared/panelId.ts` + `src/renderer/src/stores/layout.ts` — 4, 5
- `PanelHost.vue` / `PanelTabAdd.vue` — 5 only
- Settings schema — 3 (grants display is settings UI, no new keys required beyond optional `widgets.grants` later)

Standing M2.5 policy: cards 5 and 6 ship palette entries + Settings controls with the feature, not in a polish pass.

---

## 0.26.1 hardening (WS3-8..11)

An audit on 2026-10-20 found most of the manifest contract accepted at discovery but ignored at runtime. What changed, and where the code now differs from the sketches above:

- **Theme.** The host pushes a `WidgetTheme` (`{ colorMode, vars }`) on `widget:ready` and every repaint. `vars` holds concrete values for every `--kleron-*` token and every `bridge.css` alias (`theme/widgetTheme.ts`). The SDK writes them, plus `color-scheme` and a `dark`/`light` class, onto the widget's `<html>`.
- **Sandbox.** Both jails (served assets and `data/`) are symlink-aware (`confineRealPath`). The Settings source link is http(s)-only. Every response sends `nosniff`. Discovery validates `trigger`, `refresh` (interval ≥ 1000 ms), `flyout`, `action`, `menu` and permission value types.
- **Iframe lifecycle.** One owner (`stores/widgets.ts`, "Iframe placement"). Every external iframe lives in a hidden body mount from start. Panel and flyout borrow it through `WidgetIframeHost` (the latest claim wins; a release falls back to the previous claim) and move it with `Element.moveBefore`, so it isn't reloaded. Widget panels use Dockview's `renderer: 'always'`. Disable/enable stops and starts the widget. Status runs `loading` → `active` on `widget:ready`, or `error` after 15 s.
- **Manifest features.** A thin-widget `action` runs on click (`host:command` or an http(s) open). `menu` is a right-click `UContextMenu` with an optional confirm step. `surfaces: ['panel']` hides the gadget. `refresh.onFocus` works. While the widget's panel is open, a gadget click focuses it (Q1).
- **SDK.** `onRefresh` / `onCommand` / `onTheme` take any number of listeners and return an unsubscribe. `request()` rejects with `timeout` after 30 s.
- **Palette.** "Open … Widget" entries follow the registry and hide with `panels.enabled.widget`. There is a new `widgets:reload` command and `widgets.reload` shortcut.

---

## Deferred on purpose

- Project-local widget folders
- npm / zip install
- `panel.multiInstance`
- MCP pass-through and `fs.project`
- WebContentsView host / agent screenshot of a widget
- Marketplace
- Migrating AllUrBase widgets

---

## Verify (spike exit criteria)

- All 8 questions answered with a recommended path and a named fallback.
- Manifest extensions are additive; `type` / `trigger` / `flyout` / existing permissions keep their meaning.
- Follow-on cards scoped with dependsOn + file-overlap notes.
- No production behavior change; builtins still load via `App.vue:346-347`.
- `npm run lint && npm run typecheck` unaffected (this spike touches wiki + board only).
