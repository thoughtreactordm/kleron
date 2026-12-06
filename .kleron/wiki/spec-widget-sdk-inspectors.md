---
title: 'Spec: Widget and panel SDK — hardening and inspector foundations'
created: '2026-11-17T17:32:57.050Z'
updated: '2026-11-17T17:32:57.050Z'
---
# Spec: Widget and panel SDK — hardening and inspector foundations

Workstream: **WS3 Panel Widgets API** (continuation). Status: draft 2026-11-17, cards cut 2026-11-20 (WS3-12..22, §5). Current state checked against `0-28-0/integration` at `9536d7f0`.

Related:
- [[direction-positioning-and-design]] §4 — the design direction this implements
- [[panel-widgets-api-design]] — the v1 design; its locked sandbox decisions still hold
- [[spec-security-hardening]] — SEC-3 and SEC-9 overlap this spec
- [[spec-artifacts]] — artifacts are the widget authoring path in P4

## 1. Premise

The direction doc commits Kleron to **engagement through legibility**: the project is exposed as typed data that humans inspect and edit in panels and agents read and write through tools, both on the same model.

Today:
- Every typed-data panel (Kanban, Wiki, Settings, Media, Artifacts) is built by hand, with no shared table, form or tree layer.
- Widgets can't see project data at all.

This spec adds three things:

1. A **project model layer**, the "project engine".
2. **Generic built-in inspectors** and generic agent tools on top of it.
3. **SDK v2**, so bespoke widgets can join the same model. It also closes the widget hardening items and makes widgets easier for people and agents to create.

## 2. Current state (verified)

**Manifest (`src/shared/widgets.ts`, checked by `validateWidgetManifest` in `src/shared/widgetPolicy.ts`):**
- `apiVersion: 1`, `id` (must equal the folder name), `name`, `author`, `icon`
- `type: 'thin' | 'rich'`, `entry`
- `surfaces: ('gadget' | 'panel')[]`, `panel { title, defaultSlot, minWidth, minHeight, singleton }`
- `trigger`, `action`, `menu`, `permissions`, `refresh`, `flyout`
- Unknown permission keys fail discovery.

**Surfaces:**
- Gadget: bottom-bar trigger, plus a flyout for `rich`.
- Panel: a Dockview tab `widget:<id>` via `layout.openWidgetPanel`, placed by `resolvePosition`, listed in the add-panel catalog and the command palette.
- One iframe per widget, shared by the flyout and the panel.
- One panel per id: `singleton: false` is ignored.
- Panel widgets can't pop out (`withHostingLimits`), and that stays (§4.5).
- The registry is app-scoped, not per space. Layout persists per project path.

**SDK (`kleron-widget://<id>/__kleron.js`):**
- `widgetId`, `theme`, `setData`, `createContextCard`
- `onRefresh`, `onCommand`, `onTheme`
- `request`, `fs.read/write/list`, `settings.get`, `openExternal`
- Transport is `postMessage` with source, origin and id checks, relayed over IPC `widgets:call` to `widgetCapabilities.ts`.

**Permissions:** `network`, `shell.openExternal`, `contextCards`, `fs.widget`, `settings.read`. Not supported:
- project files
- file watching
- the active project or space
- MCP tools
- registering commands
- declaring settings

**Panels:**
- Panel kinds are a compile-time `PANEL_METADATA` map (`src/shared/panels.ts`), registered by string in `PanelHost.vue` and `PopoutShell.vue`.
- `multiInstance` kinds get `params` persisted in the Dockview snapshot (`addInstancePanel` in `stores/layout.ts`).

**Agent tools:** a static `KLERON_TOOLS` array of `defineTool` entries (`src/main/kleron-tools/`). There's no runtime registration.

**Context cards:** `ContextCard` in `src/shared/contextCards.ts`. Types: `file`, `code-selection`, `terminal-output`, `element-selection`, `insight`, `git-diff`, `kanban-card`, `widget-output`, `image`, `pasted-text`.

**Preview picking:** `src/main/preview/picker.ts` with the `data-kleron-source` binding, emitted by `@kleron/vite-plugin-source-map`.

**File watching:** `FileWatcherService` broadcasts `fs:changed` with `spaceIds`. PM data has its own watchers (`pmWatchers.ts`).

## 3. Locked decisions (proposed)

| # | Decision | Choice |
|---|---|---|
| W1 | Generic vs bespoke | **Generic inspectors are built in** (Vue and Nuxt UI, in-process, like Kanban). Widgets are for bespoke views only. Most of the generalization lives in core, not the SDK. |
| W2 | How widgets reach project data | **Only through typed model access**: `model.read` / `model.write` permissions on declared type ids. There is never a raw `fs.project`; v1's cut stands. |
| W3 | Agent parity | **A fixed set of generic tools** over the model: `kleron_model_types`, `kleron_model_query`, `kleron_model_get`, `kleron_model_write`. Widgets never register their own MCP tools. The tool count stays flat, since extra context costs agents more than it helps. |
| W4 | Project-local widgets | `.kleron/widgets/<id>/` in a repo loads **only after workspace trust**: a first-load prompt shows the widget's permissions, and the trust is pinned to a content hash. A changed hash asks again. Untrusted widgets don't load. Cloning a repo never runs its code. |
| W5 | Consent | Settings → Widgets lists each widget's permissions in plain language. Enabling a widget is a consent step. A manifest that **adds** permissions is disabled until re-approved, with the difference shown. |
| W6 | Selection | `kleron.select(ref)` publishes an entity reference to the host, which creates a new `entity` context card type and supports drag-to-chat. Built-in inspectors use the same path. |
| W7 | Instances | Panel widgets and inspectors become `multiInstance` with `params` (for example `{ typeId, recordId?, view }`), persisted in the Dockview snapshot. This lifts v1's singleton limit. |
| W8 | Versioning | `apiVersion: 2` is **additive**. v1 widgets keep working unchanged; new permissions and SDK members require v2. |
| W9 | No project code runs to discover schemas | Adapters read **declarative sources only**: JSON Schema, a SQLite schema read-only, front-matter collections with a schema file, JSON/YAML/TOML data. Kleron never imports or evaluates project TS or JS. Zod schemas arrive as JSON Schema emitted at build time (§6 Q2). |
| W10 | Out of scope | A marketplace, remote or npm install, widget-registered tools or commands, a `WebContentsView` widget host (rejected in v1), and settings writes. |
| W11 | Tiers | The inspector panel is `minTier: 'advanced'` at first (`panels.enabled.inspector`), moving to `nimble` once the second domain is validated (P5). Project-local widgets follow `widgets.enabled`. Record both in the `spec-experience-modes` tier table. |

## 4. Design

### 4.1 Project model ("project engine")

`ProjectModelService` lives in main and is keyed per space root (follow the `pmWatchers.ts` per-root pattern).

The declaration lives in `.kleron/model.json` (git-tracked):

```jsonc
{
  "version": 1,
  "types": {
    "product": { "source": { "kind": "json-dir", "path": "data/products", "schema": "schemas/product.schema.json" }, "title": "name" },
    "character": { "source": { "kind": "frontmatter", "glob": "story/characters/*.md", "schema": "schemas/character.schema.json" }, "title": "title" },
    "order": { "source": { "kind": "sqlite", "path": "dev.db", "table": "orders", "readOnly": true } }
  }
}
```

```ts
// src/shared/projectModel.ts
export interface ModelType { id: string; title: string; schema: JSONSchema; source: ModelSource; writable: boolean }
export interface RecordRef { typeId: string; recordId: string; spaceId: string }
export interface ModelQuery { typeId: string; filter?: Record<string, unknown>; sort?: { field: string; dir: 'asc' | 'desc' }[]; limit?: number; cursor?: string }
export interface ModelChange { typeId: string; recordIds: string[]; kind: 'upsert' | 'delete' }
```

- **Adapters (v1):** `json-file` (an array), `json-dir` (one file per record), `frontmatter`, `sqlite` (read-only by default). YAML and TOML come later.
- **Writes:**
  - validated against the schema
  - idempotent (content-signature writes, as the PM files already do)
  - SQLite writes need `readOnly: false` plus an explicit grant
- **Change events:** from `FileWatcherService` `fs:changed`, mapped to types by path. SQLite is polled only while a subscriber exists.
- **No declaration, no model.** Kleron does not guess at types. A future "Suggest model" action can have an agent draft `model.json` for the user to approve.

### 4.2 Built-in inspectors

- **New panel kind:** `inspector`, `multiInstance`, with params `{ typeId, recordId?, view: 'table' | 'form' | 'tree' }`. It goes into `PANEL_METADATA`, `PanelHost.vue` and `PopoutShell.vue` (inspectors can pop out).
- **Views:**
  - **Table:** `UTable`, columns from the schema, sort and filter, row selection.
  - **Form:** `UForm`, generated from JSON Schema. Unsupported schema constructs fall back to a CodeMirror JSON field.
  - **Tree:** `UTree`, for types with a parent field.
  - Graph, timeline and media grid come later.
- **Selection:** selecting a row emits an `entity` context card (W6).
- **Agent edits:** these land live through change events. A record the user is editing shows a conflict prompt, reusing the Prose agent-edit pattern.
- **Standing policy:** ship command palette entries ("Open inspector…", "Inspect type…"), a shortcut and the `panels.enabled.inspector` key with its control in `SettingsLayout.vue`.
- **Dogfood target:** a small `model.json` in a scratch project and one Kleron-internal type that's already typed data on disk (e.g. workstreams) — read-only, to prove the views.

### 4.3 Agent tools

These go in `src/main/kleron-tools/model.ts`, registered in `KLERON_TOOLS`:

- `kleron_model_types` — list types and their schemas (summarized)
- `kleron_model_query`, `kleron_model_get` — reads (`hubScope: 'read'`)
- `kleron_model_write` — gated write (`hubScope: 'write'`). It goes through `requestKleronDecision` unless the user has added it to `agents.mcp.alwaysAllow`.

Agents and inspectors call the same `ProjectModelService` methods.

### 4.4 SDK v2

New members, all requiring `apiVersion: 2`:

| Member | Permission | Notes |
|---|---|---|
| `kleron.model.types()` | `model.read` (any) | Only the types the widget was granted |
| `kleron.model.query(q)`, `.get(ref)` | `model.read: string[]` | Type ids listed in the manifest |
| `kleron.model.write(ref, patch)` | `model.write: string[]` | Schema-validated in main |
| `kleron.model.subscribe(typeId, cb)` | `model.read` | Pushed as `host:model-change` |
| `kleron.select(ref)` | `contextCards` | Emits an `entity` context card |
| `kleron.panel.params`, `onParams(cb)` | none | For multi-instance panels |
| `kleron.space` | none | `{ id, name }` only, never a path |
| `kleron.log(...)` and console forwarding | none | Dev mode only (§4.6) |

**Enforcement and trust boundary:**
- Main re-derives grants from its registry, as V7 does today.
- For project-local widgets, the registry entry also carries `{ spaceId, trustedHash }`. Main rejects calls when the widget's content hash no longer matches.
- The renderer remains the trust anchor for `widgetId` (it checks source and origin). This boundary is documented in [[panel-widgets-api-design]] ([[spec-security-hardening]] SEC-9).

**Per-space:**
- Global widgets stay app-scoped, with one iframe.
- Project-local widgets get one iframe per (widget, space). They're unloaded when their space closes and frozen while it's hidden, following the WS35-12 warm-grid rules.

### 4.5 Hardening (folded in)

- Origin check on the `kleron-widget://` handler ([[spec-security-hardening]] SEC-3; land it there, not twice).
- `fs.list` result cap (SEC-9).
- The consent screen and re-approval when permissions expand (W5).
- Builtin id collisions: a reserved id becomes a discovery error naming the clash, not a silent skip.
- Panel widgets stay docked (decided 2026-12-06). Pop-outs are separate `BrowserWindow`s, so the widget's one iframe can't move into one, and a second instance would split the panel's state from the bar's badge and flyout. `withHostingLimits` keeps `poppable = false` for widget panels. Revisit only alongside a host-synced state model that lets two instances share state.

### 4.6 Creating widgets: UI for people and agents

1. **Promote an artifact to a widget.** An HTML artifact gets a "Make this a widget" action. It generates `manifest.json` (v2) with a draft permission list inferred from the artifact's `meta.network`, shows the consent screen, then writes to `.kleron/widgets/` (project) or `~/.kleron/widgets/` (global). Artifacts already give agents a sandboxed render with screenshot and console readback, so the artifact is the authoring loop.
2. **Eject from an inspector.** "Customize view" on an inspector scaffolds a project-local widget pre-wired to that type: the manifest with `model.read: [typeId]`, an entry using `kleron.model.query` and `select`, and the widget UI kit. Users and agents start from something that works.
3. **A typed SDK, so agents don't invent the API.** Serve `kleron-widget.d.ts` and a mock host (`@kleron/widget-testing`, a local package in the repo) for tests. Update the `docs/widgets/skills/build-kleron-*-widget.md` wizards to v2, and add a wiki reference doc that agents can read through `kleron_wiki_read`.
4. **Dev loop tools.** Two gated tools:
   - `kleron_widget_reload(id)`
   - `kleron_widget_logs(id)` — returns forwarded console output, errors and unhandled rejections from widgets in dev mode

   Agents can then check their own widget work, as WS18 lets them check app work.
5. **A widget UI kit.** Serve `kleron-widget://<id>/__kleron.css`: theme tokens (already pushed as variables) plus base classes for buttons, inputs, tables, badges and empty states, styled to match Nuxt UI. This keeps agent-built widgets consistent with the app (golden rule 2), since iframes can't use Nuxt UI directly.
6. **Local templates, no marketplace.** Templates ship in the app: table with detail, timeline, graph, media grid. Sharing happens by repo (project-local widgets) or a folder export with its hash.

## 5. Phases

| Phase | Scope | Cards |
|---|---|---|
| P0 | Probe: `model.json` format against two sample projects (a web app's JSON data plus a front-matter story vault); confirm `UForm` coverage of JSON Schema; size the SQLite read path | WS3-12 |
| P1 | Hardening and consent: §4.5 plus W5. Independent and small; can land first | WS3-13, WS3-14 |
| P2 | Project engine plus inspectors plus agent tools: §4.1–4.3 (table and form first) | WS3-15 → WS3-16, WS3-17 |
| P3 | SDK v2: model access, selection, params and multi-instance, `kleron.space`; project-local widgets with trust (W4) | WS3-18 → WS3-20 |
| P4 | Creation UX: authoring kit (typed SDK, mock host, UI kit, dev-loop tools), then promote artifact, eject, templates | WS3-21 → WS3-22 |
| P5 | Second-domain validation: a writing/worldbuilding vault with characters, places and a timeline; tree and timeline views; tier review (W11) | WS3-19 |

Dependencies (as cut):
- WS3-15 needs WS3-12.
- WS3-16 and WS3-17 need WS3-15.
- WS3-18 needs WS3-14 and WS3-16.
- WS3-19 needs WS3-16.
- WS3-20 and WS3-21 need WS3-18.
- WS3-22 needs WS3-20 and WS3-21.

WS3-12, WS3-13 and WS3-14 can start in parallel.

Serialization: P2 and P3 both touch `src/shared` types, the IPC handlers and `KLERON_TOOLS`. Run their cards serially, not in parallel worktrees. WS3-16 and WS3-17 both register in shared files (`PANEL_METADATA`, `KLERON_TOOLS`, context card types) but don't overlap; still prefer serial.

## 6. Open questions

1. Is `.kleron/model.json` the right home, or should types be declared next to their data (`*.schema.json` siblings discovered by convention)? (Lean: an explicit `model.json`, with convention as a later convenience.)
2. **Zod:** a build-time emitter in `@kleron/vite-plugin-source-map` (or a sibling plugin) that writes JSON Schema for exported zod schemas, keeping W9 intact. Worth it in P2, or wait for demand?
3. **SQLite writes:** allow them at all in v1, or keep read-only until there's a migration story? **Defaulted 2026-11-20: read-only in v1** (WS3-15 rejects SQLite writes). Revisit after P2 if there's demand.
4. Should the inspector accept other entity sources besides `model.json` types (Kanban cards, wiki docs) so they share one selection and context path?
5. **Naming:** "project engine" in the UI, or keep it internal and just say "Inspector"?
