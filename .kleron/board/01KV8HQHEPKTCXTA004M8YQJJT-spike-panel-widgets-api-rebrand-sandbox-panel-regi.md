---
taskId: 01KV8HQHEPKTCXTA004M8YQJJT
title: 'Spike: Panel Widgets API — rebrand, sandbox, panel registration'
status: in-progress
priority: high
labels:
  - spike
  - widgets
  - api
workstream: WS3
workstreamId: WS3-1
effort: high
order: 0
created: '2026-06-16T15:45:18.805Z'
updated: '2026-09-03T14:58:35.007Z'
---
**Agent:** _tbd_ (effort: high) · investigation/design spike — emits the implementation card breakdown. No production behavior change.

**Goal:** Design extending the embedded AllUrBase-style widget system (manifest.json + index.js) into a Panel Widgets API where user/third-party widgets register + dock natively in Dockview like built-in panels. Rebrand AllUrBase → **Kleron** (Kleron Widgets). Sandboxed iframe/webview + capability-gated bridge. Local install for now. **Clean break** on old widgets.

**Design note:** [[panel-widgets-api-design]] (all 8 questions answered).

### Follow-on cards
| # | Card | dependsOn |
|---|---|---|
| WS3-2 | Rebrand + builtin contract | this spike |
| WS3-3 | Sandbox + capability bridge | WS3-2 |
| WS3-4 | Manifest `panel` + `widget:` ids | WS3-3 |
| WS3-5 | `WidgetPanel` + Dockview wiring | WS3-4 |
| WS3-6 | Local-install loader | WS3-3 |
| WS3-7 | Tests | WS3-5, WS3-6 |

Critical path: 2 → 3 → 4 → 5. Card 6 parallelizes off 3.

### Background (current state)
- `src/shared/widgets.ts:1-106` — manifest schema (id, name, type thin|rich, trigger, action, menu, permissions, flyout) + bridge messages.
- `src/main/ipc/widgetHandlers.ts:10-45` — `widgets:discover` scans `~/.kleron/widgets/`.
- `src/renderer/src/stores/widgets.ts:105-200` — `registerExternal()` builds HTML, injects into sandboxed iframe (`allow-scripts`), postMessage bridge.
- `src/renderer/src/widgets/` — builtins (clock/todo/pokemon) via `useWidgetStore.register()`.
- `src/renderer/src/components/layout/PanelHost.vue:39-55` — panels pre-registered as Dockview components.

### Questions to resolve
1. Full-panel dockable widgets vs sidebar/flyout gadgets (what "dock natively" means).
2. Manifest extensions for panel registration (`panelDef`?).
3. Per-widget store vs shared store.
4. Sandbox model (iframe directives vs BrowserView vs iframe+shadow-DOM+gated bridge).
5. Capability bridge surface (fs scoped, MCP pass-through, settings read-only, context cards).
6. Rebrand surface area (IPC names, builtin authors, dirs, docs; migration vs clean break).
7. Local-install loader scope (filesystem scan now; npm/zip later).
8. Dynamic Dockview component registration (runtime vs build-time vs single generic `PanelWidgetWrapper`).

### Deliverable
- Wiki design note `panel-widgets-api-design` answering all 8 + manifest schema extensions, sandbox/bridge pseudocode, rebrand+migration strategy, install/registration approach.
- Follow-on cards: rebrand+builtins, sandbox+bridge, panel-registration manifest, dynamic component loader, local-install loader, tests.

### Verify
- Note answers all 8; manifest extensions don't conflict; follow-on cards scoped; builtins still load; `npm run lint && npm run typecheck` clean.

### Lifecycle / sign-off
Entry point for WS3 — blocks its implementation cards. Push → in-review with the note linked. Context: [[pre-1-0-backlog-triage]].
