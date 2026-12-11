---
title: >-
  Spec: Widget SDK v3 — Host Agent Capabilities, Companion Backends & Live Dev
  Loop
created: '2026-12-09T01:32:34.230Z'
updated: '2026-12-10T02:57:27.109Z'
---
# Spec: Widget SDK v3 — Host Agent Capabilities, Companion Backends & Live Dev Loop

> **Status:** materialized as **WS55** (`ws55/integration`, cut from `0-29-0/integration`). Open questions resolved 2026-12-09.
> Context: [[panel-widgets-api-design]], [[widget-sdk-reference]], [[spec-widget-sdk-inspectors]], [[spec-experience-modes]].

## 1. Premise

Today's `apiVersion: 2` Widget SDK gives Kleron sandboxed UI widgets (bottom-bar gadgets and Dockview panels served from `kleron-widget://<id>/`), live theme sync, the `/__kleron.css` kit, jailed `fs.widget`, allowlisted `network`, `contextCards`, and read-only `kleron.card` / `kleron.doc`.

That works well for pure UI panels, but leaves three gaps compared to a full plugin ecosystem:

1. **No access to Kleron's agent/model layer.** Widgets cannot read provider usage windows/credits, invoke Kleron's delegator for bounded AI tasks, hand drafted prompts to chat, or register command-palette actions.
2. **No plugin-owned backend or agent tools.** Anything needing local backend logic, persistent tooling outside the widget jail, or custom MCP tools for agents currently forces either a core Kleron feature or manual out-of-band setup.
3. **High-friction authoring & install loop.** Developing a bundled Vite widget currently requires building to disk, copying/symlinking into `~/.kleron/widgets/<id>/`, and manually reloading—no live Vite HMR or watched `dist/` folder workflow *in situ*, and no one-click install UX for sharing widgets.

At the same time, loading third-party plugins **in-process** (sharing Vue/Nuxt UI/Pinia singletons in the renderer or loading arbitrary bundles into Electron `main`) would abandon Kleron's sandbox, expose Electron IPC/secrets to every plugin, and couple extensions to internal framework upgrades.

**Widget SDK v3** closes these gaps **without breaking Kleron's sandbox**, adding three opt-in layers on top of `apiVersion: 2`:

1. **Host Agent & Workspace Capabilities** (`usage.read`, bounded read-only `delegate.run`, `chat.draft`, manifest-declared palette commands) mediated by `main`.
2. **Optional Companion / MCP Backend** — a Kleron-managed local child process behind explicit user consent (supported for both global and hash-pinned project-local widgets) using a dual-channel model: stdio JSON-RPC for scoped widget UI calls and optional MCP server registration for agents/delegates.
3. **Live Dev Loop & One-Click Install UX** — Widget Dev Mode support for loading a widget from a watched local `dist/` folder or Vite dev server (HMR) with unified UI + backend log capture, plus one-click install from a local folder, `.zip`, or git URL into `~/.kleron/widgets/`.

---

## 2. Decisions (locked)

| # | Decision | Choice | Why |
|---|---|---|---|
| D1 | UI isolation | Keep the cross-origin iframe (`kleron-widget://<id>/`); **never** mount third-party code in-process in the renderer or Electron `main` | Preserves strict CSP, prevents secret/IPC leakage, and decouples plugins from Vue, Nuxt UI, Pinia, and Electron upgrades |
| D2 | Contract versioning | Additive **`apiVersion: 3`**; `1` and `2` widgets continue working unchanged | Clean opt-in gate in `src/shared/widgets.ts` and `src/shared/widgetPolicy.ts`, matching the v1 → v2 pattern |
| D3 | Kleron services stay host-owned | Agent usage, delegates, and chat handoff are exposed via `window.kleron` capabilities in `widgetCapabilities.ts`—never by handing API keys or raw IPC to plugins | Keeps credentials inside `SecretsService` and lets Kleron enforce consent, quotas, and space scoping centrally |
| D4 | Bounded `delegate.run` | Manifest declares `maxTier` (default `cheap`) and strictly **`readOnly: true`** (omitted → `true`; `readOnly: false` rejected in v3.0); host enforces per-widget concurrency/rate caps and scopes to the widget's space | Prevents runaway spend or silent filesystem mutations from a misbehaving widget while still unlocking AI-powered panels |
| D5 | Interactive agent handoff | Expose `kleron.chat.draft(...)` (opens/prefills chat with prompt + context cards for the user to send) rather than silent autonomous chat dispatch | Natural extension of `createContextCard`; keeps a human in the loop for full agent turns |
| D6 | Companion backend consent & trust | Optional `backend` block in `manifest.json`, gated by a distinct high-visibility permission (`backend.process`: *"Runs a local process on your machine"*). **Both global (`~/.kleron/widgets/`) and project-local (`.kleron/widgets/<id>/`) widgets** may declare `backend` in v3.0; project-local widgets hash-pin backend files too, and any change revokes trust and immediately kills the process | Matches `AGENTS.md` Rule #3 (isolated at the edges) and preserves WS3's fail-closed hash-pinned trust model |
| D7 | Companion runtime | **Built-in Electron Node default, system `node` opt-in:** `backend.runtime` defaults to `'node'` (Electron's built-in Node via `utilityProcess.fork` / `ELECTRON_RUN_AS_NODE=1`) and allows opt-in `'system-node'` for companions with native addons or system ABI needs | Zero external runtime requirement for most widgets while leaving a clean escape hatch for native modules |
| D8 | Widget ↔ Companion transport & MCP (dual channel) | **Dual channel (JSON-RPC + MCP):** Host-relayed scoped JSON-RPC (`kleron.backend.call` / `onEvent`) over stdio for UI ↔ companion traffic, plus separate stdio MCP registration when `backend.mcp` is enabled (via `backend.mcp.entry` or dedicated `--mcp` / `KLERON_BACKEND_MODE=mcp` launch) | Keeps UI request/event streaming decoupled from MCP's tool schema while avoiding ad-hoc localhost ports and broad `permissions.network` grants |
| D9 | Live dev loader | Watched `dist/` folders and Vite dev-server HMR URLs are strictly gated behind `widgets.devMode` (Advanced tier) and explicit user link action; production CSP is never relaxed for normal widgets | Delivers instant *in situ* iteration for widget authors without weakening the runtime sandbox |
| D10 | One-click install UX | Included in v3.0 (`WS55-5`): install into `~/.kleron/widgets/<id>/` from a local folder, `.zip` archive, or git repo URL, with fail-closed manifest validation and consent approval before enabling | Closes the authoring-to-installation loop without introducing a remote marketplace |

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
    entry: string                        // relative path confined inside the widget folder
    runtime?: 'node' | 'system-node'     // default 'node' (Electron built-in Node); 'system-node' opt-in
    mcp?: boolean | { entry?: string }   // dual-channel MCP server over stdio (own entry or --mcp mode)
    env?: string[]                       // explicit env var allowlist requested from user
    restartPolicy?: 'never' | 'on-failure'
  }

  permissions?: WidgetPermissions & {
    'usage.read'?: boolean
    'chat.draft'?: boolean
    'delegate.run'?: {
      maxTier?: 'local' | 'cheap' | 'standard'
      readOnly?: true                    // v3.0 strictly read-only (omitted → true; false rejected)
    }
    'backend.process'?: boolean
  }
}
```

Validation stays fail-closed in `validateWidgetManifest`:
- `backend` without `permissions['backend.process']: true` is rejected.
- `backend.entry` (and `backend.mcp.entry` when set) is path-traversal checked and realpath-confined via `confineRealPath` (`src/main/services/widgets/widgetPaths.ts`).
- `backend.runtime` accepts only `'node'` or `'system-node'`.
- `delegate.run.maxTier` rejects `'strong'` in v3.0; `delegate.run.readOnly: false` is rejected in v3.0.

### 3.2 Renderer SDK additions (`widgetSdk.ts`, `packages/widget-testing/kleron-widget.d.ts`)

```ts
// Usage (requires permissions['usage.read'])
kleron.usage.get(brand: AgentBrand): Promise<ProviderUsageSnapshot | null>
kleron.usage.getAll(): Promise<Record<AgentBrand, ProviderUsageSnapshot>>

// Delegates (requires permissions['delegate.run'])
kleron.delegate.run(req: {
  prompt: string
  taskClass?: 'read-digest' | 'search' | 'writing' | 'reasoning' | 'review'
  maxTier?: 'local' | 'cheap' | 'standard' // clamped to manifest grant & global widgets.delegateMaxTier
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
| Companion lifecycle | `src/main/services/widgets/WidgetBackendManager.ts` *(new)* | Spawn companion on widget enable using Electron built-in Node (`utilityProcess.fork` / `ELECTRON_RUN_AS_NODE=1`) by default or system `node` (`resolveSpawnTarget`) when `runtime: 'system-node'`. Stop cleanly on disable, project-local trust revocation, or app quit. Sanitized environment (no inherited Kleron secrets). Bounded restart backoff on crash. Dual-channel stdio JSON-RPC bridge (`call` / `onEvent`) + pipe stdout/stderr to `widgetDevLog.ts` tagged `source: 'backend'` |
| MCP integration | `src/main/services/sessionMcp.ts`, `src/main/services/KleronMcpService.ts`, `src/main/services/McpLibraryService.ts` | Surface approved widget companions with `backend.mcp` enabled as managed stdio MCP servers (clearly attributed to `widget:<id>`, supporting `backend.mcp.entry` or `--mcp` / `KLERON_BACKEND_MODE=mcp` launch) so agents and delegates can invoke their tools under standard approval gates |
| Dev live loader | `src/main/services/widgets/widgetProtocol.ts`, `src/main/ipc/widgetHandlers.ts` | When `widgets.devMode` is enabled, allow linking a dev widget to either a watched external build directory (auto-reloading on change) or a local Vite dev server (`http://localhost:<port>`) for HMR inside the panel while keeping `/__kleron.js`, `/__kleron.css`, and origin-checked `postMessage` intact |
| One-click installer | `src/main/services/widgets/widgetInstaller.ts` *(new)*, `src/main/ipc/widgetHandlers.ts`, `SettingsWidgets.vue` | Stage, validate fail-closed, and copy/extract/clone a widget from a local folder, `.zip` archive (zip-slip confined), or git URL into `~/.kleron/widgets/<id>/`, then trigger discovery and open the consent modal before enabling |
| Palette commands | `src/renderer/src/stores/widgets.ts`, command palette registration | Register/unregister manifest `commands` as `<Widget Name>: <title>` while the widget is enabled; invoking dispatches `host:command` |

---

## 4. Security, Trust & Consent

- **Tiered consent screen** (`WidgetConsentModal.vue`, `WidgetPermissionList.vue`, `SettingsWidgets.vue`): group grants by risk level:
  1. *Read & UI* (`model.read`, `usage.read`, `settings.read`, `chat.draft`, `contextCards`)
  2. *Network & Storage* (`network`, `fs.widget`, `shell.openExternal`)
  3. *AI / Spend* (`delegate.run` — shows exact `maxTier` cap and read-only guarantee)
  4. *Local Process* (`backend.process` — distinct `UAlert` warning showing the exact `entry` script path, `runtime`, requested `env` vars, and whether `mcp` is enabled)
- **Strict revocation (global + project-local):** Project-local widgets (`.kleron/widgets/<id>/`) may declare `backend` in v3.0 because `TrustedFolder` hashes all files in the widget directory (including backend scripts). If `WidgetRegistryService.verify` detects any folder hash change, Kleron immediately revokes UI serving, cancels in-flight delegate jobs, terminates the companion process, and withdraws its MCP server registration.
- **No silent spend:** Delegate jobs started by a widget appear in Kleron's existing delegate status/monitoring surface with `owner: widget:<id>` so the user can inspect cost/activity or cancel runaway jobs.
- **Diagnostics:** All new main-process logs follow `docs/DIAGNOSTICS.md` (`[widgets]` / `[widget-backend]` tags, IDs in `data`, budgeted repeat warnings on crash loops).

---

## 5. Dev Loop, Install UX & Testing Parity

- **Dev link command:** **Widgets: Link Dev Widget…** (available only when `widgets.devMode` is on) lets an author point Kleron at:
  - a local build directory (e.g., `my-widget/dist` containing `manifest.json` — watched for rebuilds, auto-reloaded without copying into `~/.kleron/widgets/`), or
  - a local `manifest.json` + Vite dev server URL (`http://localhost:5173`) for live HMR in a Dockview panel.
- **One-click install:** **Widgets: Install Widget…** (palette + `SettingsWidgets.vue` action) supports local folder pick, `.zip` archive import, or git repo URL clone into `~/.kleron/widgets/<id>/` with fail-closed validation and consent review before enabling.
- **Unified dev logs:** `kleron_widget_logs` returns both iframe console/errors (`source: 'ui'`) and companion process stdout/stderr/lifecycle events (`source: 'backend'`).
- **Mock host parity:** Extend `packages/widget-testing` (`createMockHost`) with `usage`, `delegate`, `chat.draft`, and `backend` stubs so v3 widget logic stays unit-testable with vitest outside Kleron.

---

## 6. Settings, Palette, Shortcuts & Experience Modes

All new settings live under `src/shared/settings/` (`types.ts`, `defaults.ts`, `metadata.ts`) and wire into `src/renderer/src/components/settings/SettingsWidgets.vue` via `settingModel(key)`:

| Key | Type / default | Tier |
|---|---|---|
| `widgets.allowBackends` | `boolean`, `true` (per-widget consent still required; acts as a global kill switch) | `'ungated'` *(sub-setting of `panels.enabled.widget`)* |
| `widgets.delegateMaxTier` | `'local' \| 'cheap' \| 'standard'`, `'cheap'` | `'ungated'` *(sub-setting of `panels.enabled.widget`)* |

- **Palette entries:** manifest-declared widget commands (`<Widget Name>: <title>`), **Widgets: Link Dev Widget…**, **Widgets: Unlink Dev Widget…**, **Widgets: Install Widget…**, **Widgets: Restart Widget Backend**.
- **Experience modes:** Panel Widgets remain `min: 'advanced'` ([[spec-experience-modes]]).

---

## 7. Phased Card Breakdown — Workstream WS55 (`ws55/integration`)

| Wave | Card | Title | Scope | Depends on |
|---|---|---|---|---|
| Wave 1 — Host capabilities | `WS55-1` | Manifest v3 schema, policy, global settings & tiered consent UI | `apiVersion: 3`, new permission keys, `commands`, `backend` (`runtime: 'node' \| 'system-node'`, dual-channel `mcp`), fail-closed validation, risk-grouped consent UI & global settings | — |
| Wave 1 — Host capabilities | `WS55-2` | `usage.read`, `chat.draft` & manifest palette commands | Wire `usage.*` to `getProviderUsageService()`, `chat.draft` to chat composer handoff, and manifest `commands` into command palette | `WS55-1` |
| Wave 1 — Host capabilities | `WS55-3` | Bounded read-only `delegate.run` capability | Wire `delegate.*` to `delegateJobService`, enforce tier ceiling (`min(manifest, global)`), read-only enforcement, concurrency/rate quotas, `owner: widget:<id>`, cancel-on-disable | `WS55-1` |
| Wave 2 — Dev loop & install | `WS55-4` | Live dev widget loader (watched `dist/` + Vite HMR) | Dev-mode-only link/unlink IPC, directory watcher auto-reload, Vite dev URL iframe bridge with SDK injection, palette entries | `WS55-1` |
| Wave 2 — Dev loop & install | `WS55-5` | One-click widget install UX (local folder, `.zip`, git URL) | Staged fail-closed installer into `~/.kleron/widgets/<id>/` (folder, zip-slip-safe `.zip`, shallow git clone), overwrite guard, Settings UI + palette entry, consent flow | `WS55-1` |
| Wave 3 — Companion backend | `WS55-6` | `WidgetBackendManager` & `kleron.backend.*` stdio JSON-RPC bridge | Built-in Node default + `system-node` opt-in spawn/stop/restart backoff, confined entry, sanitized env, dual-channel stdio JSON-RPC (`call`/`onEvent`/`status`), project-local hash revocation kill, unified dev logs | `WS55-1` |
| Wave 3 — Companion backend | `WS55-7` | Companion MCP server registration & agent tool bridge | Register `backend.mcp` companions as managed stdio MCP servers attributed to `widget:<id>`, expose tools to CLI/ACP agents & delegates under standard approval gates, revoke on disable/trust change | `WS55-6` |
| Wave 4 — Polish & testing | `WS55-8` | SDK v3 types, `@kleron/widget-testing` parity, reference example & docs | Update `kleron-widget.d.ts`, mock host v3 parity, reference v3 example (delegate + dual-channel companion MCP), `widget-sdk-reference` & `docs/widgets/README.md` | `WS55-2`, `WS55-3`, `WS55-4`, `WS55-5`, `WS55-6`, `WS55-7` |

**File overlap (serialize):**
- `WS55-1`, `WS55-2`, `WS55-3`, and `WS55-6` all touch `src/main/services/widgets/widgetCapabilities.ts` and `src/main/services/widgets/widgetSdk.ts` — serialize or partition carefully when dispatching parallel agents.
- `WS55-4` and `WS55-5` both touch `src/main/ipc/widgetHandlers.ts` and `src/renderer/src/components/settings/SettingsWidgets.vue` — serialize them or land `WS55-4` first.

---

## 8. Resolved Open Questions (2026-12-09)

1. **Companion runtime:** Built-in Electron Node by default (`runtime: 'node'`, via `utilityProcess.fork` / `ELECTRON_RUN_AS_NODE=1`), with manifest opt-in to `'system-node'` for companions that need native addons or system Node ABI.
2. **UI ↔ Companion protocol:** Dual channel — separate stdio JSON-RPC for widget UI calls (`kleron.backend.call` / `onEvent`) alongside stdio MCP when `backend.mcp` is enabled.
3. **Project-local companion backends:** Allowed in v3.0 for `.kleron/widgets/<id>/` with hash-pinned folder trust (covering backend files) and immediate process kill + revocation on any hash mismatch.
4. **Write-capable delegates:** Deferred; `delegate.run` remains strictly read-only in v3.0 (`readOnly: false` rejected).
5. **Packaging & install UX:** Included in v3.0 as `WS55-5` (one-click install from local folder, `.zip`, or git repo URL into `~/.kleron/widgets/`).

---

## 9. Out of Scope (v3)

- In-process Vue / Nuxt UI / Pinia plugin mounting (no shared renderer singletons).
- Loading external code into Electron `main`.
- Write-capable (`readOnly: false`) or shell-capable widget delegates.
- Forked full-frontend hot-swapping (`Use Custom Frontend…` / bootstrap bundle override — separate developer-only concern).
- Splitting Kleron's core 306 IPC channels into a localhost WebSocket daemon.
- Public plugin marketplace or automatic remote updates.
