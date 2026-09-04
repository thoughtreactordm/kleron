---
taskId: 01M1KWCRS0DR9X01XQAXADCASY
title: 'Rebrand + builtin contract — apiVersion 1, kleron SDK, skip unsigned manifests'
status: in-progress
priority: high
labels:
  - widgets
  - rebrand
workstream: WS3
workstreamId: WS3-2
dependsOn:
  - 01KV8HQHEPKTCXTA004M8YQJJT
agent: claude-opus-4.8
effort: low
order: 0
created: '2026-09-03T14:57:29.887Z'
updated: '2026-09-04T00:19:57.097Z'
---
**Agent:** _tbd_ (effort: low) · First implementation card after [[panel-widgets-api-design]] (Q6).

**Goal:** Rebrand the injected widget SDK and close the door on pre-v1 manifests. No Dockview work, no protocol work. Builtins must keep loading.

### Scope
- `src/shared/widgets.ts` — add `WIDGET_API_VERSION = 1` and optional `apiVersion` on `WidgetManifest`. Do not add `panel` / `surfaces` yet (WS3-4).
- `src/renderer/src/stores/widgets.ts:34-62` `buildBridgeHtml` — rename injected global `bridge` → `kleron`. **No `bridge` alias** (clean break). Keep `postMessage` as-is; origin lock is WS3-3.
- `src/renderer/src/stores/widgets.ts:212-222` `loadExternalWidgets` — skip discovered manifests whose `apiVersion !== 1` (console warn). Builtins registered via `register()` are exempt.
- `src/renderer/src/components/settings/SettingsWidgets.vue` — heading/copy “Kleron Widgets”; custom-empty state already points at `~/.kleron/widgets/`.
- `src/renderer/src/widgets/builtins.ts` + clock/todo/pokemon — `author: 'Kleron'` already; do not invent `apiVersion` on builtins.
- Optional, low-priority: alias `window.kleron.widgets` in the **renderer preload only** (`src/preload/index.ts:1144-1152` already owns `window.kleron = { preview }`). Never inject that object into an iframe. Skip this if it collides with WS3-3 file overlap — IPC channel names `widgets:*` stay.

### Out of scope
- `kleron-widget://`, CSP, capability dispatcher (WS3-3).
- `panel` manifest block, `parsePanelId` (WS3-4).
- `WidgetPanel.vue` (WS3-5).
- Discovery validation beyond `apiVersion` (WS3-6).

### Verify
- Clock / Todo / Pokemon still appear in the bottom bar after `registerBuiltinWidgets()` (`App.vue:346-347`).
- A folder under `~/.kleron/widgets/` whose manifest lacks `apiVersion` does not load.
- Settings section reads “Kleron Widgets”.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Push → in-review. Design: [[panel-widgets-api-design]] Q6.
