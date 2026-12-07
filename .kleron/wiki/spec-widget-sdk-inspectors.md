---
title: 'Spec: Widget and panel SDK — hardening and inspector foundations'
created: '2026-11-17T17:32:57.050Z'
updated: '2026-12-06T12:00:00.000Z'
---
# Spec: Widget and panel SDK — hardening and inspector foundations

Workstream: **WS3 Panel Widgets API** (continuation). Status: draft 2026-11-17, cards cut 2026-11-20 (WS3-12..22, §5). Current state checked against `0-28-0/integration` at `9536d7f0`.

> **Cut back 2026-12-06.** The declared project model didn't fit Kleron, so most of this spec was removed after it shipped. What remains: the widget platform (project-local widgets, trust and consent, the panel surface with multi-instance params, `space`, the authoring kit, Make this a widget from an artifact) and a read-only `kleron.model.types/query/get/subscribe` plus `select` over the built-in `kleron.card` and `kleron.doc` types. Removed: the Inspector panel; `.kleron/model.json` and its json-file, json-dir, frontmatter and SQLite sources; schema validation and `model.write`; the `kleron_model_*` agent tools; the four widget templates and the Customize view / New Widget paths. Sections below describe the original design. [[widget-sdk-reference]] is the as-built reference.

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
| W11 | Tiers | The inspector panel was `minTier: 'advanced'` at first (`panels.enabled.inspector`). **It moved to `nimble` in WS3-19**, after the worldbuilding vault validated the model (§8). Project-local widgets follow `widgets.enabled`. Record both in the `spec-experience-modes` tier table. |

## 4. Design

### 4.1 Project model ("project engine")

`ProjectModelService` lives in main and is keyed per space root (follow the `pmWatchers.ts` per-root pattern).

The declaration lives in `.kleron/model.json` (git-tracked). The shape below is the one WS3-12 locked; the full rules are in §7.1.

```jsonc
{
  "version": 1,
  "types": {
    "product": { "source": { "kind": "json-dir", "path": "data/products" }, "schema": "schemas/product.schema.json", "title": "name", "relations": { "categoryId": "category" } },
    "character": { "source": { "kind": "frontmatter", "glob": "story/characters/*.md" }, "schema": "schemas/character.schema.json", "title": "name" },
    "order": { "source": { "kind": "sqlite", "path": "dev.db", "table": "orders" } }
  }
}
```

```ts
// src/shared/projectModel.ts (as built in WS3-15; the file is the reference)
export interface ModelType { id: string; label: string; titleField?: string; schema: JSONSchema; source: ModelSource; writable: boolean; readOnlyReason?: string; idField?: string; idStable: boolean; relations: Record<string, string>; diagnostics: string[] }
export interface RecordRef { typeId: string; recordId: string; spaceId: string }
export interface ModelQuery { typeId: string; filter?: Record<string, unknown>; search?: string; sort?: { field: string; dir: 'asc' | 'desc' }[]; limit?: number; cursor?: string }
export interface ModelChange { typeId: string; recordIds: string[]; kind: 'upsert' | 'delete'; renames?: { from: string; to: string }[] }
```

WS3-15 notes: IPC is `model:state|query|get|write|subscribe|unsubscribe` plus the `model:changed` push (`{ changes, typesChanged, spaceIds }`). An upsert with empty `recordIds` means "re-read the type" (a SQLite poll). Writes take `{ ref, patch, unset?, create? }`. Schema bundling flattens each external `$ref` target into its own top-level def, because zod resolves only one-level `#/$defs/<name>` refs (a nested pointer silently validates nothing).

- **Adapters (v1):** `json-file` (an array), `json-dir` (one file per record), `frontmatter`, `sqlite` (read-only by default). YAML and TOML come later.
- **Writes:**
  - validated against the schema
  - idempotent (content-signature writes, as the PM files already do)
  - SQLite writes need `readOnly: false` plus an explicit grant
- **Change events:** from `FileWatcherService` `fs:changed`, mapped to types by path. SQLite is polled only while a subscriber exists.
- **No declaration, no model.** Kleron does not guess at types. A future "Suggest model" action can have an agent draft `model.json` for the user to approve.

### 4.2 Built-in inspectors

- **New panel kind:** `inspector`, `multiInstance`, with params `{ typeId, recordId?, view: 'table' | 'form' | 'tree' | 'timeline' }`. It goes into `PANEL_METADATA`, `PanelHost.vue` and `PopoutShell.vue` (inspectors can pop out).
- **Views:**
  - **Table:** `UTable`, columns from the schema, sort and filter, row selection.
  - **Form:** `UForm`, generated from JSON Schema. Unsupported schema constructs fall back to a CodeMirror JSON field.
  - **Tree:** `UTree`, for types with a parent field.
  - **Timeline:** `UTimeline`, for types with a date or order field.
  - Graph and media grid come later.
- **Selection:** selecting a row emits an `entity` context card (W6).
- **Agent edits:** these land live through change events. A record the user is editing shows a conflict prompt, reusing the Prose agent-edit pattern.
- **As built (WS3-19):** `InspectorTree` and `InspectorTimeline` read the whole type (`queryAllRecords`, capped at 2,000 with a notice) and share `InspectorRecordToolbar` (open, add to chat). The **parent field** is the first top-level single-string field whose `relations` entry points at the type itself (`place.region → place`); a list self-relation (`character.allies`) doesn't count. A parent that doesn't resolve, or that closes a cycle, leaves the record at the root. **Timeline fields** are top-level `date`/`date-time` strings, then integers named for an order (`order`, `position`, `chapter`, `episode`, `scene`, `act`…); a plain count like `population` isn't one. With more than one, a picker chooses; the value shows as written and records without one sort last. Each view tab only appears when the type has its field. One click selects in all three list views, a second click within 400 ms opens the form, and the form's Back returns to the view it came from.
- **Standing policy:** ship command palette entries ("Open inspector…", "Inspect type…"), a shortcut and the `panels.enabled.inspector` key with its control in `SettingsLayout.vue`.
- **As built (WS3-16):** `InspectorPanel.vue` with `InspectorTable`/`InspectorForm` under `components/panels/inspector/`; the schema walker is `utils/inspectorSchema.ts`; opens go through `openInspector` (`composables/useInspectorPanel.ts`), which reuses a panel already showing the same type and view. "Inspect Type…" is a prefix-less palette scope over the model's types (`Ctrl+Alt+I`); "Open Inspector…" opens one on its type picker (bindable, unbound). Selecting a row registers it with the panel's selection provider (so Pin Selection pins it), the toolbar's Add to chat pins it, and dragging the title cell drops it into chat as an `entity` card (`source.metadata.ref` holds the `RecordRef`). The form validates with `z.fromJSONSchema` minus `$body`, saves the changed top-level fields only (`diffRecord`), and shows the ProseDiskAlert-style Keep mine / Take theirs / Compare prompt when a dirty record changes underneath it. Dates use `UInput type="date"` / `"datetime-local"` rather than `UInputDate`, because `@internationalized/date` isn't a direct dependency; switch when it becomes one. The tree view landed in WS3-19; the `kleron.workstream` dogfood type is not built yet.
- **Dogfood target:** a small `model.json` in a scratch project and one Kleron-internal type that's already typed data on disk (e.g. workstreams) — read-only, to prove the views.

### 4.3 Agent tools

These go in `src/main/kleron-tools/model.ts`, registered in `KLERON_TOOLS`:

- `kleron_model_types` — list types and their schemas (summarized)
- `kleron_model_query`, `kleron_model_get` — reads (`hubScope: 'read'`)
- `kleron_model_write` — gated write (`hubScope: 'write'`). It goes through `requestKleronDecision` unless the user has added it to `agents.mcp.alwaysAllow`.

Agents and inspectors call the same `ProjectModelService` methods.

- **As built (WS3-17):** records are named by `"<type>/<id>"` refs (the same form as the `entity` card preview; split at the first `/`). `kleron_model_types` gives one field line per type (`name*: string`, `categoryId*: string → category`), not the schema. Query rows cut strings past 160 characters; `kleron_model_get` returns the record whole. `kleron_model_write` takes `{ ref, set?, unset?, create? }`, refuses a read-only type, a missing record or a no-op write without asking, and its approval card (`ChatModelWritePreview.vue`) shows each changed field's before and after. The service resolves by PM root (`projectModelForRoot`), so a model is served only while its space is open. The tools follow `panels.enabled.inspector` and are curated for the http-agentic loop.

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

**As built (WS3-18, 2026-12-06):**
- **Instances get one iframe each.** A `singleton: false` widget's first panel stays `widget:<id>` and shows the widget's shared iframe, the one that also backs its badge and flyout. Each further panel is `widget:<id>:<n>` and runs its own iframe for as long as the panel is mounted. Sharing one iframe can't work, for two reasons. A DOM node is in one place at a time, so two visible panels need two documents. And each instance has its own `params`, which one JS heap would have to multiplex. Instance iframes are panel-only: their `setData` is dropped, so the badge has one source. A widget that needs state shared across instances keeps it in `fs.widget` or the model.
- **Scope of model calls.** The renderer sets the frame's space on each `widgets:call` (never the widget), and main stamps `RecordRef.spaceId` itself. A frame follows the shown space: its subscriptions move to the new space's model and it gets a fresh `host:space`.
- **Selection.** `kleron.select` is a main call: main checks `model.read` on the type and `contextCards`, reads the record, and the renderer builds the card with the inspector's `buildEntityCard` from what main returned.
- **Writes** resolve with the `ModelWriteResult` either way, so a widget sees schema issues the way the inspector form does.
- **Unknown type ids** are checked at discovery against the visible space's model and shown as warnings in Settings → Widgets. With no space open there is nothing to check against.
- **Consent.** Each type is its own grant, `model.read:<typeId>` / `model.write:<typeId>`, so adding a type triggers re-approval (W5).
- `kleron.onSpace(cb)` was added next to `kleron.space`. Global widgets outlive a space switch, so without it a widget showing records would go stale.

**As built (WS3-20, project-local widgets, W4):**
- **Ids.** A project widget in `.kleron/widgets/<folder>/` runs as `<folder>--<key>`, where the key is 8 hex digits of the sha256 of its space id. So the project one never shadows a global widget with the same folder name. Each space gets its own origin, iframe and storage. A global folder named in that shape is skipped as reserved. The id is the URL host, so the folder name can be at most 53 characters.
- **Trust.** Trust pins a sha256 of every file in the folder (names and bytes). It's kept in `<userData>/widget-trust.json` as `{ hash, grants }` per id, never in the repo. The prompt sends back the hash it showed, so trust can't land on content the user didn't review. An untrusted widget is `new`. A trusted one whose hash moved is `changed`, and its diff is against the trusted grants. Neither is registered in main, so neither is served or granted anything.
- **Enforcement.** Main's registry entry keeps `{ spaceId, dir, trustedHash }`. Before every protocol response and every `widgets:call`, `verify` re-walks the folder (stat only) and re-reads the bytes only when a name, size or mtime moved. Checks within 1 s of the last pass are skipped, so a load's burst of requests costs one walk. On a mismatch, the entry is revoked, the protocol answers 403, calls are denied, and a `widgets:changed` push makes the renderer re-run discovery and prompt again. A project widget's calls are scoped to its own space, whatever space the renderer shows.
- **Confinement.** `.kleron/widgets` must resolve inside the PM root, and each widget folder must resolve inside `.kleron/widgets`. Inside the folder, a symlink that leads out, a dangling one, or a symlinked folder fails the widget. So what was hashed is exactly what can be served. The folder is capped at 1,000 files and 16 MB. The `fs.widget` jail is `<userData>/widget-data/<id>/`: a project widget never writes into the repo.
- **Lifecycle.** Discovery runs again when the live spaces change (`space:live-changed`) and when a live space's `.kleron/widgets/` changes on disk (FileWatcher's `fs:changed`). The renderer reconciles: widgets of a closed space stop and their iframes go, changed ones restart, and the rest keep running. A project frame stays pinned to its space. While another space shows, it's frozen: no refresh ticks and no model pushes. On thaw it gets a refresh, plus a re-read if it missed a change. Its bottom-bar trigger shows only while its space does.
- **Prompt.** At first sight of an untrusted or changed widget, a toast names the space and links to Settings → Widgets. Project widgets are listed there under "From projects", and the consent modal reads "Trust …" with the permission diff. Project widgets follow `widgets.enabled` like the rest, so no new setting or tier was needed.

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

**As built (WS3-22, items 1, 2 and 6):**
- **One flow.** "Make this a widget…" (artifact **More actions**, HTML only), "Customize view" (inspector toolbar and `inspector:customize-view`) and "New widget…" (`widgets:new`) all open one modal. `widgets:draft` returns the manifest, grants, file list and warnings for the consent step. `widgets:create` re-drafts, refuses grants the user wasn't shown and an existing folder, writes the folder with one rename, and then trusts it (project, at the hash just written) or approves it (global) in the same tick. That way the file watcher never sees an untrusted widget, and no trust prompt follows.
- **Artifact rewrite.** The widget CSP is `script-src 'self'`, so the page is rewritten by `convertArtifactPage` (shared, pure). Inline scripts become `script-N.js`. CDN scripts and stylesheets that the artifact's own policy allows are fetched into `vendor/` at create time, and a redirect must stay on the same host. The SDK is loaded first. `network` holds the `meta.network` hosts plus any allowed hosts the page still names. Everything that can't carry over is a consent-step warning: inline handlers, `javascript:` links, URL module imports, `eval`, and web fonts. Context cards aren't requested.
- **Templates** live in `src/main/services/widgets/templates/<id>/` (`index.html` + `app.js`, bundled `?raw`). Each reads one type and finds its fields from `kleron.model.types()` at run time, so the only per-widget value is the type id put into `app.js`. Eject maps the inspector view: table and form become table, timeline stays timeline, and tree becomes graph.
- **Folder export with hash** was not built. Sharing is by repo for now.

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

1. Is `.kleron/model.json` the right home, or should types be declared next to their data (`*.schema.json` siblings discovered by convention)? (Lean: an explicit `model.json`, with convention as a later convenience.) **Answered by WS3-12: `model.json`** (§7.6).
2. **Zod:** a build-time emitter in `@kleron/vite-plugin-source-map` (or a sibling plugin) that writes JSON Schema for exported zod schemas, keeping W9 intact. Worth it in P2, or wait for demand?
3. **SQLite writes:** allow them at all in v1, or keep read-only until there's a migration story? **Defaulted 2026-11-20: read-only in v1** (WS3-15 rejects SQLite writes). Revisit after P2 if there's demand.
4. Should the inspector accept other entity sources besides `model.json` types (Kanban cards, wiki docs) so they share one selection and context path? **Answered by WS3-12: yes for reading, as built-in types, never for writing** (§7.6).
5. **Naming:** "project engine" in the UI, or keep it internal and just say "Inspector"?

## 7. Probe findings (WS3-12, 2026-12-06)

The P0 spike ran against two fixture projects committed under `src/main/services/projectModel/__fixtures__/` for the P2 tests:

- **`web-app/`**: `category` (`json-file`), `product` (`json-dir`, schema with an external `$ref`, a `oneOf`, formats and nested objects) and `order` (`sqlite`, built from `dev.sql`; `dev.db` is gitignored so the repo holds no binary).
- **`story-vault/`**: front-matter `character`, `place` and `event`. It includes a place in a subfolder (`coast/saltmarsh.md`), flow and block YAML lists, quoted and unquoted dates, and a record with no body.

The probes ran in Node against the repo's own dependencies (`zod` 4.6.7, `js-yaml` 4, `better-sqlite3` 13.2). Everything in this section is locked for WS3-15 unless it is marked as a recommendation.

### 7.1 `model.json` v1 shape (locked)

```jsonc
{
  "version": 1,                       // anything else: the whole file is rejected with one diagnostic
  "types": {
    "<typeId>": {                     // ^[a-z][a-z0-9-]*$, unique
      "label": "Product",             // optional, display name; default = typeId
      "source": { "kind": "json-dir", "path": "data/products" },
      "schema": "schemas/product.schema.json", // required except for sqlite, where it is derived
      "id": "slug",                   // json-file only, and required there (§7.2)
      "title": "name",                // optional, a top-level field; default title → name → record id
      "relations": { "categoryId": "category", "related": "product" } // optional, field → typeId
    }
  }
}
```

| Source `kind` | Fields | Notes |
|---|---|---|
| `json-file` | `path`, optional `pointer` (a JSON Pointer to the array; default is the root) | One array of objects |
| `json-dir` | `path`, optional `glob` (default `*.json`, not recursive) | One object per file |
| `frontmatter` | `glob` (`**` allowed) | YAML front matter; the markdown body is the reserved field `$body` |
| `sqlite` | `path`, `table` | Read-only in v1 (§6 Q3); no `readOnly` key until writes exist |

Where the format strained, and what was decided:

- **`schema` sits on the type, not in `source`.** The schema describes the record, not the storage, and `sqlite` has none to point at. The §4.1 draft had it inside `source`.
- **Every path is relative to the project root**, the folder that holds `.kleron/`, and must stay inside it. A `..` that escapes is a type error.
- **`title` needed a default.** Story vaults use `name` for characters and `title` for places and events. A missing `title` falls back to the `title` field, then `name`, then the record id. The order fixture sets `customer_email` explicitly.
- **Relations live in `model.json`, not in the schema.** JSON Schema has no foreign key. An `x-kleron-ref` keyword would mean editing the project's own schemas, and ajv's strict mode rejects unknown keywords. A relation field holds one id, or an array of ids, of the target type. An id that doesn't resolve is shown as an unresolved chip, not treated as an error. Relations are a UI and agent hint only, and nothing cascades. Wikilinks in a front-matter body (`[[the-flood]]`) are not relations in v1.
- **The body of a front-matter record** is exposed as `$body`. It sits outside the schema, so the schema doesn't have to declare it. The `$` prefix keeps it from colliding with a front-matter key called `body`.
- **Front-matter YAML must load with `CORE_SCHEMA`, not js-yaml's default.** With the default schema, an unquoted `date: 1203-11-02` loads as a JS `Date` and fails `format: date` (probed: the event fixture fails validation with the default schema and passes with `CORE_SCHEMA`). Writes must dump with `CORE_SCHEMA` too: the default dumper rewrites `1203-11-02` as `'1203-11-02'`, which churns the file. The existing `src/main/util/frontmatter.ts` uses the default schema for kanban and wiki and must stay that way for them, so the model adapter takes a `CORE_SCHEMA` variant of it. Writes still re-emit flow lists (`allies: [mira-vell]`) as block lists. That is accepted churn on first edit; preserving the original style needs a CST editor, which is out of v1.
- **Writes keep defaults out of the file.** zod applies `default` while parsing (probed: `{}` parses to `{ "status": "draft" }`), and `UForm` does the same on submit (`transform` defaults to `true`). A write validates the merged record and then writes the user's patch, never zod's output. Otherwise opening a record and saving it would add default values to the file. Inspector forms set `:transform="false"`.

### 7.2 Record ids (locked)

| Source | Record id | Rename |
|---|---|---|
| `json-dir` | File basename without `.json`; folder-qualified when basenames clash (below) | A file rename is a rename (below) |
| `json-file` | The value of the declared `id` field, as a string | Editing the id field through the model is a rename. A type with no `id` is rejected, because array indexes aren't stable. Duplicate or missing ids make those records invalid, each listed in the type's diagnostics. |
| `frontmatter` | File basename without `.md`, **even under `**`**; folder-qualified when basenames clash (below) | A file rename is a rename. |
| `sqlite` | The primary key: one PK column gives its value as a string; a composite PK gives a JSON array string (`"[2,1]"`) | No pairing; an update to a PK is a delete plus an upsert |
| `sqlite`, no PK | `rowid`, with `ModelType.idStable: false` | `VACUUM` can renumber an implicit rowid. Read-only, so this only affects a reopened selection. |

- **Why basenames, not paths, for front matter:** vaults refer to records by name (`home: saltmarsh`, `[[harrowgate]]`). In the fixture, `saltmarsh` lives at `story/places/coast/saltmarsh.md`, so a path-based id would break every reference to it.
- **Clashing basenames (WS3-24, replaces "a type error naming both"):** when two or more files in one type share a basename, each is served under its path below the glob's base, without the extension: `north/harbor` and `south/harbor`. A file directly in the base folder keeps the plain name (`harrowgate` next to `coast/harrowgate`). The type gets one diagnostic per clash naming the ids and saying a bare `harbor` reference resolves only once the names differ. Every other record keeps its plain id, and nothing is dropped. When one of the files is renamed, the other gets its plain id back, and rename pairing reports `north/harbor → harbor` so an open inspector follows. Rejected: dropping both records (writers hit clashes often in vaults, and the records disappeared), and path ids for every record (they break references, above).
- **File names as ids (WS3-24, replaces `SAFE_ID`):** a `json-dir` or `frontmatter` id is a file name, so natural names are allowed: `The Silver Gate`, `Éowyn`, `St. Ives`. A create refuses only what breaks a file name on some OS, hides the file or leaves the folder: an empty name, a leading or trailing space or `.`, `\ : * ? " < > |` and control characters, Windows device names (`CON`, `NUL`, `COM1` and so on), and names over 200 characters. Names are not Unicode-normalised.
- **Where a create writes (WS3-24):** a create id may carry folders under the glob's base, as in `north/harbor` or `coast/Gull Rock`. The file must still match the glob, so a non-recursive glob refuses a folder. The new record's id is its file name (`harbor`), and `kleron_model_write` reports it with "filed as". A create refuses a name another file in the type already has, anywhere under the glob, naming that file. A model write never creates a clash, so it never turns an existing record's plain id into a folder-qualified one under its references. Clashes come only from files made outside Kleron, and the read side handles them.
- **Pairing renames:** within one change batch, a delete and an upsert in the same type whose content signatures match become a rename. `ModelChange` gains `renames?: { from: string; to: string }[]`. An inspector open on `from` follows to `to`. References in other records are **not** rewritten in v1; they become unresolved chips. Rewriting them is a later agent-assisted action.
- **The id is not a form field.** For `json-dir` and `frontmatter` it is the file name. For `json-file` the id field renders read-only. Renaming is its own action, not an inline edit.

### 7.3 Form generation and the CodeMirror fallback (locked)

`UForm` **does not generate fields from a schema.** It validates a `state` object against any Standard Schema (zod, valibot, yup and so on) and routes errors to `UFormField`s by dotted `name`. JSON Schema is not a Standard Schema. So the inspector needs two pieces:

1. **Validation:** `z.fromJSONSchema(bundled)` (zod 4.6, already a dependency) returns a zod schema that has `~standard` and goes straight into `UForm`'s `schema` prop. Main uses the same conversion to validate writes, so the renderer and main share one validator. Its issue paths (`price.amount`, `tags.1`) match `UFormField` names. Array items need `error-pattern`.
   - **External `$ref`s must be bundled first.** zod throws `External $ref is not supported`, so the loader resolves relative file refs inside the project root into `$defs` and rewrites them to `#/$defs/<name>`. The bundled product schema then validates the good fixture and rejects every broken field with the right path.
   - **Constructs zod can't convert:** `if`/`then`/`else`, `not` and `dependentRequired`/`dependentSchemas` throw. A type whose schema uses them **loads read-only**, with a diagnostic naming the keyword. It is not loaded unvalidated. ajv (2020-12 plus `ajv-formats`) is only a transitive dependency today, through the MCP SDK. Recommendation: promote it to a direct dependency only if a real project hits these constructs.
   - Draft-07 `definitions`, local and recursive `$ref`, `oneOf`/`anyOf`/`allOf`, `const`, `["T","null"]`, `prefixItems`, `patternProperties`, `uniqueItems` and the `date`, `date-time`, `email` and `uri` formats all convert and validate correctly. Unknown formats (`color`) and `x-*` keywords are ignored.
2. **Rendering:** a small JSON Schema → Nuxt UI field walker (WS3-16), using these mappings:

| JSON Schema | Control |
|---|---|
| `string` | `UInput`; `UTextarea` when `maxLength` is over 200 or `contentMediaType: text/markdown` |
| `string` + `format: email` / `uri` | `UInput type="email"` / `type="url"` |
| `string` + `format: date` | `UInputDate`, converting between `CalendarDate` and an ISO string at the field edge |
| `string` + `format: date-time` | `UInputDate` + `UInputTime`, keeping the ISO string |
| `number` / `integer` | `UInputNumber` (step 1 for `integer`; `minimum` and `maximum` passed through) |
| `boolean` | `USwitch` |
| `enum` (scalars) | `USelect` |
| `const` | Read-only `UBadge` |
| `["T", "null"]` | The control for `T`, with a clear button that sets `null` |
| `array` of `string` | `UInputTags` |
| `array` of `enum` | `USelectMenu multiple` |
| A relation field (§7.1) | `USelectMenu` over the target type's records (title shown, id stored) |
| `object` with `properties` | A nested `UFormField` group, dotted names, up to depth 2 |
| `array` of objects | A repeatable nested `UForm` per item (the Nuxt UI nested-list pattern), up to depth 2 |
| `$body` | A CodeMirror markdown field |

**Fallback list:** these render as a CodeMirror JSON field for that property only, not the whole record. `codemirror-json-schema` is already a dependency, so the field gets schema completion and linting.

- `oneOf` / `anyOf` (including discriminated unions such as the product's `shipping`). A later native candidate: a union where every branch has a `const` discriminator becomes a `USelect` plus that branch's fields.
- `allOf`
- `additionalProperties` maps and `patternProperties`
- `prefixItems` tuples
- recursive `$ref`
- arrays of arrays
- anything nested deeper than depth 2
- `type` arrays other than `["T", "null"]`
- any property in a type that loaded read-only because of the zod gaps above (it renders, but every control is disabled)

### 7.4 SQLite read path (measured)

Probed with `better-sqlite3` 13.2 against `dev.sql` padded to 100,003 orders (10.6 MB), on a Linux desktop:

| Operation | Cost |
|---|---|
| `new Database(path, { readonly: true, fileMustExist: true })` | 0.06 ms |
| `PRAGMA table_xinfo(orders)` (columns, declared types, `notnull`, `pk` position) | 0.19 ms |
| `SELECT sql FROM sqlite_schema` (to read `CHECK (status IN (…))` into an enum) | 0.04 ms |
| `count(*)` | 1.1 ms |
| Page of 50, keyset (`WHERE id > ? ORDER BY id LIMIT 50`), last page | 0.03 ms |
| Page of 50, `LIMIT/OFFSET`, last page | 0.44 ms |
| Sort on an unindexed column, offset 5000 | 44.6 ms |
| `LIKE '%…%'` filter, first page | 3.3 ms |
| Full scan with `.iterate()` | 40.6 ms |
| `PRAGMA data_version` ×1000 | 1.6 ms (1.6 µs each) |

- **Schema:** build the JSON Schema from `table_xinfo`. Map `INTEGER` → `integer`, `REAL` → `number`, `TEXT` → `string`, `BLOB` → read-only, `notnull` → `required`, and `CHECK (col IN (…))` → `enum` (a simple regex over `sqlite_schema.sql`; anything else is ignored). Read `foreign_key_list` for relation hints. Composite PKs and `WITHOUT ROWID` tables read as expected.
- **Paging:** use a keyset cursor (`ModelQuery.cursor`) on the PK when sorting by PK, and `LIMIT/OFFSET` for any other sort. Every query has a hard row cap. Sorting by an unindexed column costs one table scan (about 45 ms at 100k rows), which is fine for v1. Show the row count only when it is cheap.
- **Opening:** use one long-lived read-only connection per (space, db file), opened on first subscriber or query and closed when the space closes. Calls are synchronous on the main thread, so every query has a row cap and a page size of 50–200. Move to a worker only if real projects show stalls.
- **Busy writers:** while another process holds an exclusive write lock (rollback journal), reads fail with `SQLITE_BUSY` after the `timeout`. Use `timeout: 50` and surface it as a transient "database busy" (`swallowTransient`), not a hard error.
- **WAL:** a read-only open of a WAL database needs write access to its directory for the `-shm` file (`SQLITE_READONLY_DIRECTORY` otherwise). That is rare for a dev db in a repo; it is reported as a type diagnostic.

**Change detection (locked):** poll `PRAGMA data_version` on the long-lived connection **every 2 s, only while a subscriber exists** (an open inspector or a widget `subscribe`). It is per-connection and changes only when **another** connection commits. Probes confirmed it changes for writes from another connection in the same process and from another process, stays put when nothing is written, and changes for a WAL commit. On a change, re-read the visible page and emit `ModelChange { kind: 'upsert' }` for the type, with no row diffing in v1. Also check `PRAGMA schema_version` on each tick and re-read the schema when it moves (probed: `ALTER TABLE` bumps it).

Don't use file events:
- In WAL mode, a commit changes only `-wal`, and the main file's mtime does not move (probed).
- The dev db is normally gitignored, and `FileWatcherService` never emits for gitignored paths.

### 7.5 Change events for file sources (finding)

`fs:changed` carries **directories, not files** (`{ dirs, root, spaceIds }`), and skips anything matched by `.gitignore`. So:

- `ProjectModelService` maps a changed dir to every type whose `path`/`glob` base contains it, rescans those types' files, and diffs per-record content signatures to produce `ModelChange`s and rename pairs (§7.2).
- A source under a gitignored path (generated JSON, a `data/` folder kept out of git) **never gets events.** Such a type gets its own narrow watcher on its source path while it has a subscriber, and a diagnostic says it is gitignored. Model data shouldn't silently go stale.

### 7.6 Answers to §6 Q1 and Q4

**Q1: `model.json`, not schemas discovered next to the data.** Every strain the probe found needs a place to live that a sibling `*.schema.json` doesn't have: the id rule (`id` for `json-file`), the title field, relations between types, the source kind and glob, and SQLite tables that have no schema file at all. Putting them in the schema means non-standard keywords in the project's own files (ajv strict mode rejects them). Convention-based discovery can still come later as a "Suggest model" action that drafts `model.json`.

**Q4: yes for reading, as built-in types; never for writing.** Kanban cards, wiki docs and workstreams appear as reserved, read-only types (`kleron.card`, `kleron.doc`, `kleron.workstream`; dotted ids can't collide with `model.json` ids, which disallow dots). That puts them on one table, selection and `entity` context-card path. Writes stay with their own services and tools (`kleron_kanban_*`, `kleron_wiki_*`), which carry lifecycle rules (moves, worktree binding, approvals) the generic `kleron_model_write` must not bypass.
- `kleron.workstream` is the §4.2 dogfood type. It was planned for P2 (WS3-16) and is still not built.
- **As built (WS3-25):** `kleron.card` ("Kanban cards") and `kleron.doc` ("Wiki docs") are defined in `services/projectModel/builtins.ts`, with source `{ kind: 'builtin', of: 'kanban' | 'wiki' }`. `model.json` can't declare that kind.
  - **Where they show:** every space's `ModelState` lists them after the declared types, even with no `model.json`. `declared` stays `false` there, and the inspector's type picker adds a line saying how to declare your own types.
  - **Read-only:** they're `writable: false`. The `readOnlyReason` names `kleron_kanban_*` or `kleron_wiki_*`. `ProjectModelService.write` refuses them, and so does `kleron_model_write`, before it asks for approval.
  - **Records:** a card's id is its `taskId`. Its data is its front matter: unset fields are left out, foreign keys are kept but never override Kleron's, and the body is `$body`. `dependsOn` is a relation to `kleron.card`. A doc's id is its vault-relative name (`notes/setup`, so the ref is `kleron.doc/notes/setup`). Its data is `title`, `created`, `updated`, its foreign front-matter keys and `$body`. Both use `title` as the title field. Their schemas are written in the code and never used to validate.
  - **Reads:** records come through `KanbanService.listCards` and `WikiService.list`, bound to the PM root. The registry passes these in as `ProjectModelDeps.builtins`, so the service stays Electron-free.
  - **Change events:** the registry's broadcast tap sends each root's `kanban:changed` / `wiki:changed` to `handleBuiltinChanged`. Like a file source, a type is re-read and diffed only once something has read it.
  - **Inspector views:** the table, form (read-only, `$body` in the markdown field) and timeline work as for any type. Cards get a timeline from `created`/`updated` and the `order` integer, and docs from `created`/`updated`. Neither type has a single-string self-relation, so neither gets a tree tab (§4.2). The palette's "Inspect Type…" labels them `built-in · read-only`.
  - **Widgets:** a widget can read them through `model.read:kleron.card` / `model.read:kleron.doc`, which `WIDGET_MODEL_TYPE_PATTERN` already accepts.

## 8. Second domain findings (WS3-19, 2026-12-06)

The `story-vault` fixture (front-matter `character`, `place`, `event`) was used as a working project in a headless dev build, in Nimble mode. Browsing, tree and timeline, editing in the form, selecting into chat (toolbar, Pin Selection, drag) and writes landing live all worked. The `kleron_model_*` tools were exercised against the vault in `modelTools.test.ts` (types, search by prose, front-matter edit, create with a `$body`). **The model holds up with no runtime and the schema in front matter**, so W11's tier move went ahead.

**Fixed in WS3-19**

- **The agent's "no model" hint was web-only.** `NO_MODEL` showed only a `json-dir` `product` example. It now also shows a front-matter `character` example and says the schema covers the YAML fields while the body is `$body`.
- **Relation pickers read one page.** A target type with more than 200 records lost the rest, and the order was arbitrary. Pickers now read the whole type, sorted by label.
- **An `entity` card JSON-escaped the prose.** A front-matter body sat inside the JSON as one escaped string and used up the 4,000-character preview. The preview is now the fields as JSON, then the body as markdown.

**Recorded, not fixed (each needs a design call)**

1. **Duplicate basenames drop both records.** Ids are basenames under `**` (§7.2), so `places/north/harbor.md` and `places/south/harbor.md` both disappear, leaving one diagnostic. Name clashes are common in a vault. **Decided in WS3-24:** folder-qualified ids, only for the clashing files (§7.2).
2. **A new front-matter record lands in the glob's base folder.** With `story/places/**/*.md`, a create always writes `story/places/<id>.md` and never a subfolder. The create also checks only that path for a clash, so it can create a basename duplicate (1) and make both records vanish after the write. **Decided in WS3-24:** a create id may name a subfolder (`north/harbor`), and a create refuses a name already used anywhere in the type (§7.2).
3. **Ids must match `SAFE_ID`** (`[A-Za-z0-9_][A-Za-z0-9._-]*`). Writers name files `The Silver Gate.md` or `Éowyn.md`. Reading works, because ids are basenames, but a create with such an id is refused. **Decided in WS3-24:** any portable file name is an id (§7.2).
4. **`format: date` assumes the Gregorian calendar.** ISO dates like `1180-04-12` round-trip, but an in-world calendar (`Year 312 of the Third Age`) fails schema validation and shows blank in the date input. Guidance for vaults: give in-world dates a plain string (no `format`) and add an order field (`chapter`, `order`) for sequencing. The timeline shows values as written but sorts strings by code point, so `Year 9` sorts after `Year 10`.
5. **Relation ids show raw in the table** (`home: harrowgate`), and `[[wikilinks]]` in a body are not linked to records. Slugs read well enough in a vault. Resolving relation cells to titles is a later polish for every domain.
6. **The palette's "Inspect Type…" suffix shows the source kind** (`frontmatter`, `json-dir`), which is jargon to a writer.
7. **The Compare diff for a front-matter record is titled `<type>/<id>.json`** and diffs JSON, not the markdown file.
8. **Flow lists become block lists on first write** (already accepted in §7.1). In a git-tracked vault, the first edit of a record produces a noisy diff.
9. **The `$body` editor has a fixed height** (`h-64`), which is short for long prose.
10. **A schema file is mandatory for every type.** A writer has to hand-write JSON Schema before a single note loads. This is the "Suggest model" action from §7.6 Q1, and it matters more here than for web apps.

**Tier decision:** `panels.enabled.inspector` moves to `minTier: 'nimble'` (the `kleron_model_*` tools follow it). Nothing above blocks a Nimble user on a working vault. Findings 1–3 are the ones a writer would hit first, and are worth a card before the panel reaches Lite. WS3-24 resolved them. The Inspector has no new-record form (its only create is Restore, after a delete), so a subfolder create goes through `kleron_model_write` or a widget's `model.write`.
