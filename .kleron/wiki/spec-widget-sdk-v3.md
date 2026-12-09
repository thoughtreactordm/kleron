---
title: >-
  Spec: Widget SDK v3 — Host Agent Capabilities, Companion Backends & Live Dev
  Loop
created: '2026-12-09T01:32:34.230Z'
updated: '2026-12-09T01:32:34.230Z'
---
# Spec: Widget SDK v3 — Host Agent Capabilities, Companion Backends & Live Dev Loop

> **Status:** draft spec (2026-12-08). Not materialized: no workstream or cards yet — queued to pick up after **WS53** (0.29.0 Stabilization).
> Context: [[panel-widgets-api-design]], [[widget-sdk-reference]], [[spec-widget-sdk-inspectors]], [[spec-experience-modes]].

## 1. Premise

Today's `apiVersion: 2` Widget SDK gives Kleron sandboxed UI widgets (bottom-bar gadgets and Dockview panels served from `kleron-widget://<id>/`), live theme sync, the `/__kleron.css` kit, jailed `fs.widget`, allowlisted `network`, `contextCards`, and read-only `kleron.card` / `kleron.doc`.

That works well for pure UI panels, but leaves three gaps compared to a full plugin ecosystem:

1. **No access to Kleron's agent/model layer.** Widgets cannot read provider usage windows/credits, invoke Kleron's delegator for bounded AI tasks, hand drafted prompts to chat, or register command-palette actions.
2. **No plugin-owned backend or agent tools.** Anything needing local backend logic, persistent tooling outside the widget jail, or custom MCP tools for agents currently forces either a core Kleron feature or manual out-of-band setup.
3. **High-friction authoring loop.** Developing a bundled Vite widget currently requires building to disk, copying/symlinking into `~/.kleron/widgets/<id>/`, and manually reloading—no live Vite HMR or watched `dist/` folder workflow *in situ*.

At the same time, loading third-party plugins **in-process** (sharing Vue/Nuxt UI/Pinia singletons in the renderer or loading arbitrary bundles into Electron `main`) would abandon Kleron's sandbox, expose Electron IPC/secrets to every plugin, and couple extensions to internal framework upgrades.

**Widget SDK v3** closes all three gaps **without breaking Kleron's sandbox**, adding three opt-in layers on top of `apiVersion: 2`:

1. **Host Agent & Workspace Capabilities** (`usage.read`, bounded `delegate.run`, `chat.draft`, manifest-declared palette commands) mediated by `main`.
2. **Optional Companion / MCP Backend** — a Kleron-managed local child process behind explicit user consent that can both serve custom MCP tools to Kleron's agents/delegates and answer scoped RPC calls from its own widget UI.
3. **Live Dev Loop** — Widget Dev Mode support for loading a widget from a watched local `dist/` folder or Vite dev server (HMR), with unified UI + backend log capture.

---

## 2. Decisions (proposed)

| # | Decision | Choice | Why |
|---|---|---|---|
| D1 | UI isolation | Keep the cross-origin iframe (`kleron-widget://<id>/`); **never** mount third-party code in-process in the renderer or Electron `main` | Preserves strict CSP, prevents secret/IPC leakage, and decouples plugins from Vue, Nuxt UI, Pinia, and Electron upgrades |
| D2 | Contract versioning | Additive **`apiVersion: 3`**; `1` and `2` widgets continue working unchanged | Clean opt-in gate in `src/shared/widgets.ts` and `src/shared/widgetPolicy.ts`, matching the v1 → v2 pattern |
| D3 | Kleron services stay host-owned | Agent usage, delegates, and chat handoff are exposed via `window.kleron` capabilities in `widgetCapabilities.ts`—never by handing API keys or raw IPC to plugins | Keeps credentials inside `SecretsService` and lets Kleron enforce consent, quotas, and space scoping centrally |
| D4 | Bounded `delegate.run` | Manifest declares `maxTier` (default `cheap`) and `readOnly` (default `true`; no write/shell in v3.0); host enforces per-widget concurrency/rate caps and scopes to the widget's space | Prevents runaway spend or silent filesystem mutations from a misbehaving widget while still unlocking AI-powered panels |
| D5 | Interactive agent handoff | Expose `kleron.chat.draft(...)` (opens/prefills chat with prompt + context cards for the user to send) rather than silent autonomous chat dispatch | Natural extension of `createContextCard`; keeps a human in the loop for full agent turns |
| D6 | Companion backend consent & trust | Optional `backend` block in `manifest.json`, gated by a distinct high-visibility permission (`backend.process`: *"Runs a local process on your machine"*). Project-local widgets hash-pin backend files too; any change revokes trust and kills the process | Matches `AGENTS.md` Rule #3 (isolated at the edges) and preserves WS3's fail-closed trust model |
| D7 | Widget ↔ Companion transport | Host-relayed scoped RPC (`kleron.backend.call` / `onEvent`) over the managed child process's stdio rather than ad-hoc localhost ports | Avoids port collisions, CSRF/localhost exposure, and forcing plugins to request broad `permissions.network` grants |
| D8 | Agent tool exposure | When `backend.mcp` is enabled, Kleron registers the companion as an MCP server through its existing MCP plumbing, subject to normal agent tool approval rules | Gives plugins first-class agent & delegate tools without inventing a second tool-registration system |
| D9 | Live dev loader | Watched `dist/` folders and Vite dev-server HMR URLs are strictly gated behind `widgets.devMode` (Advanced tier) and explicit user link action; production CSP is never relaxed for normal widgets | Delivers instant *in situ* iteration for widget authors without weakening the runtime sandbox |

---

## 3. Architecture & Data Shapes

### 3.1 Manifest additions (`src/shared/widgets.ts`, `src/shared/widgetPolicy.ts`)

```ts
interface WidgetManifestV3 extends WidgetManifest {
  apiVersion: 3

  // Palette entries that dispatch `host:command` to `kleron.onCommand(id, cb)`.
  commands?: Array<{
    id: string       // ^[a-z][a-z0-9-]*$
    title: string    // shown as "<Widget Name>: <title>"
    icon?: string
  }>

  // Optional local companion process (requires permissions['backend.process']: true).
  backend?: {
    entry: string                   // relative path confined inside the widget folder
    runtime?: 'node'                // default 'node'
    mcp?: boolean                   // true = exposes MCP server over stdio
    env?: string[]                  // explicit env var allowlist requested from user
    restartPolicy?: 'never' | 'on-failure'
  }

  permissions?: WidgetPermissions & {
    'usage.read'?: boolean
    'chat.draft'?: boolean
    'delegate.run'?: {
      maxTier?: 'local' | 'cheap' | 'standard'
      readOnly?: boolean            // v3.0 requires true (or omitted → true)
    }
    'backend.process'?: boolean
  }
}
```

Validation stays fail-closed in `validateWidgetManifest`:
- `backend` without `permissions['backend.process']: true` is rejected.
- `backend.entry` is path-traversal checked and realpath-confined via `confineRealPath` (`src/main/services/widgets/widgetPaths.ts`).
- `delegate.run.maxTier` rejects `'strong'` in v3.0 (or requires an explicit future opt-in).

### 3.2 Renderer SDK additions (`widgetSdk.ts`, `packages/widget-testing/kleron-widget.d.ts`)

```ts
// Usage (requires permissions['usage.read'])
kleron.usage.get(brand: AgentBrand): Promise<ProviderUsageSnapshot | null>
kleron.usage.getAll(): Promise<Record<AgentBrand, ProviderUsageSnapshot>>

// Delegates (requires permissions['delegate.run'])
kleron.delegate.run(req: {
  prompt: string
  taskClass?: 'read-digest' | 'search' | 'writing' | 'reasoning' | 'review'
  maxTier?: 'local' | 'cheap' | 'standard' // clamped to manifest grant
  timeoutSeconds?: number                  // clamped to host max
}): Promise<{ jobId: string }>
kleron.delegate.await(jobId: string): Promise<WidgetDelegateResult>
kleron.delegate.status(jobId?: string): Promise<WidgetDelegateStatus[]>
kleron.delegate.cancel(jobId: string): Promise<void>

// Chat handoff (requires permissions['chat.draft'])
kleron.chat.draft(req: {
  prompt: string
  contextCards?: WidgetContextCardPayload[]
}): Promise<void>

// Companion backend bridge (requires backend + permissions['backend.process'])
kleron.backend.call<T = unknown>(method: string, args?: Record<string, unknown>): Promise<T>
kleron.backend.onEvent(event: string, cb: (payload: unknown) => void): () => void
kleron.backend.status(): Promise<{ state: 'stopped' | 'starting' | 'running' | 'crashed'; error?: string }>
```

### 3.3 Main-process wiring

| Layer | File(s) | Responsibility |
|---|---|---|
| Capability dispatcher | `src/main/services/widgets/widgetCapabilities.ts` | Authorize and route `usage.*` → `getProviderUsageService()` (`src/main/ipc/usageHandlers.ts`), `delegate.*` → `delegateJobService` (`src/main/services/delegate/DelegateJobService.ts`), `backend.*` → `WidgetBackendManager`. Enforce per-widget delegate concurrency/rate quotas and cancel active jobs when a widget is disabled or revoked |
| Companion lifecycle | `src/main/services/widgets/WidgetBackendManager.ts` *(new)* | Spawn companion on widget enable; stop cleanly on disable, trust revocation, or app quit. Sanitized environment (no inherited Kleron secrets). Bounded restart backoff on crash. Pipe stdout/stderr to `widgetDevLog.ts` tagged `source: 'backend'` |
| MCP integration | `src/main/services/McpLibraryService.ts` / agent MCP bridge | Surface approved widget companions with `backend.mcp: true` as managed MCP servers (clearly attributed to their widget id) so agents and delegates can invoke their tools under standard approval gates |
| Dev live loader | `src/main/services/widgets/widgetProtocol.ts`, `src/main/ipc/widgetHandlers.ts` | When `widgets.devMode` is enabled, allow linking a dev widget to either a watched external build directory (auto-reloading on change) or a local Vite dev server (`http://localhost:<port>`) for HMR inside the panel while keeping `/__kleron.js`, `/__kleron.css`, and origin-checked `postMessage` intact |
| Palette commands | `src/renderer/src/stores/widgets.ts`, command palette registration | Register/unregister manifest `commands` as `<Widget Name>: <title>` while the widget is enabled; invoking dispatches `host:command` |

---

## 4. Security, Trust & Consent

- **Tiered consent screen** (`SettingsWidgets.vue`): group grants by risk level:
  1. *Read & UI* (`model.read`, `usage.read`, `settings.read`, `chat.draft`, `contextCards`)
  2. *Network & Storage* (`network`, `fs.widget`, `shell.openExternal`)
  3. *AI / Spend* (`delegate.run` — shows exact `maxTier` cap and read-only guarantee)
  4. *Local Process* (`backend.process` — distinct `UAlert` warning showing the exact `entry` script path and whether `mcp` is enabled)
- **Strict revocation:** If a project-local widget's folder hash changes (`WidgetRegistryService.verify`), Kleron immediately revokes UI serving, cancels in-flight delegate jobs, and terminates its companion process.
- **No silent spend:** Delegate jobs started by a widget appear in Kleron's existing delegate status/monitoring surface with `owner: widget:<id>` so the user can inspect cost/activity or cancel runaway jobs.
- **Diagnostics:** All new main-process logs follow `docs/DIAGNOSTICS.md` (`[widgets]` / `[widget-backend]` tags, IDs in `data`, budgeted repeat warnings on crash loops).

---

## 5. Dev Loop & Testing Parity

- **Dev link command:** **Widgets: Link Dev Widget…** (available only when `widgets.devMode` is on) lets an author point Kleron at:
  - a local build directory (e.g., `my-widget/dist` containing `manifest.json` — watched for rebuilds, auto-reloaded without copying into `~/.kleron/widgets/`), or
  - a local `manifest.json` + Vite dev server URL (`http://localhost:5173`) for live HMR in a Dockview panel.
- **Unified dev logs:** `kleron_widget_logs` returns both iframe console/errors (`source: 'ui'`) and companion process stdout/stderr/lifecycle events (`source: 'backend'`).
- **Mock host parity:** Extend `packages/widget-testing` (`createMockHost`) with `usage`, `delegate`, `chat.draft`, and `backend` stubs so v3 widget logic stays unit-testable with vitest outside Kleron.

---

## 6. Settings, Palette, Shortcuts & Experience Modes

All new settings live under `src/shared/settings/` (`types.ts`, `defaults.ts`, `metadata.ts`) and wire into `src/renderer/src/components/settings/SettingsWidgets.vue` via `settingModel(key)`:

| Key | Type / default | Tier |
|---|---|---|
| `widgets.allowBackends` | `boolean`, `true` (per-widget consent still required; acts as a global kill switch) | `'ungated'` *(sub-setting of `panels.enabled.widget`)* |
| `widgets.delegateMaxTier` | `'local' \| 'cheap' \| 'standard'`, `'cheap'` | `'ungated'` *(sub-setting of `panels.enabled.widget`)* |

- **Palette entries:** manifest-declared widget commands (`<Widget Name>: <title>`), **Widgets: Link Dev Widget…**, **Widgets: Unlink Dev Widget…**, **Widgets: Restart Widget Backend**.
- **Experience modes:** Panel Widgets remain `min: 'advanced'` ([[spec-experience-modes]]).

---

## 7. Phased Card Breakdown (to materialize after WS53)

| Wave | # | Card | Scope | Depends on |
|---|---|---|---|---|
| 1 — Host capabilities | 1 | Manifest v3 schema, policy & tiered consent UI | `apiVersion: 3`, new permission keys, fail-closed validation, risk-grouped consent prompt & global kill-switch settings | — |
| 1 — Host capabilities | 2 | `usage.read`, `chat.draft` & manifest palette commands | Wire `usage.*` to `getProviderUsageService()`, `chat.draft` to chat composer handoff, and manifest `commands` into command palette | 1 |
| 1 — Host capabilities | 3 | Bounded `delegate.run` capability | Wire `delegate.*` to `delegateJobService`, enforce tier ceiling, read-only default, concurrency/rate quotas, `owner: widget:<id>`, cancel-on-disable | 1 |
| 2 — Dev loop | 4 | Live dev widget loader (watched `dist/` + Vite HMR) | Dev-mode-only link/unlink IPC, directory watcher auto-reload, Vite dev URL iframe bridge with SDK injection, palette entries | 1 |
| 3 — Companion backend | 5 | `WidgetBackendManager` & `kleron.backend.*` RPC | Process spawn/stop/restart backoff, confined entry, sanitized env, stdio JSON-RPC bridge, trust-revocation kill, unified dev logs | 1 |
| 3 — Companion backend | 6 | Companion MCP server registration | Register `backend.mcp: true` companions with Kleron's MCP pipeline so agents/delegates can call their tools under standard approval gates | 5 |
| 4 — Polish & testing | 7 | SDK types, `@kleron/widget-testing` v3, examples & docs | Update `kleron-widget.d.ts`, mock host v3 parity, reference example (delegate + companion MCP), `widget-sdk-reference` & `docs/widgets/README.md` | 2, 3, 4, 5, 6 |

**File overlap (serialize):** Cards 1, 2, 3, and 5 all touch `src/main/services/widgets/widgetCapabilities.ts` and `src/main/services/widgets/widgetSdk.ts` — serialize or partition carefully when dispatching parallel agents.

---

## 8. Open Questions (resolve before cutting cards)

1. **Companion runtime:** Use Electron's built-in Node (`utilityProcess.fork` / `ELECTRON_RUN_AS_NODE=1`) vs. the user's system `node`? `utilityProcess.fork` guarantees a known Node 24 runtime without requiring system Node and isolates crashes cleanly, while system `node` avoids Electron ABI surprises if a companion bundles native deps.
2. **Unified MCP protocol vs. dual RPC:** If a companion is already an MCP server over stdio, should `kleron.backend.call(toolName, args)` simply invoke its MCP tools/resources (one protocol for both UI and agents), or should UI RPC and MCP be separate channels? A single MCP transport is dramatically simpler for plugin authors.
3. **Project-local companion backends:** Should `.kleron/widgets/<id>/` (checked into a git repo) be allowed to declare a `backend` in v3.0 (even with hash-pinned trust), or should v3.0 restrict `backend` to global `~/.kleron/widgets/` first?
4. **Write-capable delegates:** Keep `delegate.run` strictly read-only/tool-less in v3.0, or allow `readOnly: false` with a per-job user confirmation gate?
5. **Packaging & install UX:** Should v3 include a one-click install from a local folder / `.zip` / git repo URL into `~/.kleron/widgets/`, or defer distribution to a follow-up workstream?

---

## 9. Out of Scope (v3)

- In-process Vue / Nuxt UI / Pinia plugin mounting (no shared renderer singletons).
- Loading external code into Electron `main`.
- Forked full-frontend hot-swapping (`Use Custom Frontend…` / bootstrap bundle override — separate developer-only concern).
- Splitting Kleron's core 306 IPC channels into a localhost WebSocket daemon.
- Public plugin marketplace or automatic remote updates.
