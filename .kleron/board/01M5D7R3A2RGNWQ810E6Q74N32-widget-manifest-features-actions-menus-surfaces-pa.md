---
taskId: 01M5D7R3A2RGNWQ810E6Q74N32
title: 'Widget manifest features: actions, menus, surfaces, palette, popout'
status: in-progress
priority: medium
labels:
  - widgets
workstream: WS3
workstreamId: WS3-10
dependsOn:
  - 01M5D7QV7X3WES2P0WRBR56W5S
order: 126
created: '2026-10-20T18:04:01.728Z'
updated: '2026-10-20T19:27:21.598Z'
---
From the 2026-10-20 widgets API audit (batch 3 of 4). Manifest fields that discovery accepts but the runtime ignores.

## Decisions needed first (user)
- `action` / `menu`: implement, or drop from the manifest.
- Popped-out widget panel: run a second widget instance in the popout window, or make widget panels non-poppable.

## Gaps
- **`action` is a no-op** (`WidgetSlot.vue` `handleAction`). Nothing posts `host:command`, so `kleron.onCommand` never fires. `shell-open` is also dead.
- **`menu`** (right-click context menu; `command`, `separator`, `confirm`) is never rendered. Use `UContextMenu`.
- **`surfaces: ['panel']` still shows a gadget.** `WidgetHost.vue` should filter with `widgetHasGadgetSurface`.
- **`refresh.onFocus`** is never read.
- **Palette:** `panel:open-widget-*` (`useWidgetCommands.ts`) is never unregistered (the command registry has no unregister), and isn't gated on `panels.enabled.widget`. Add a Reload Widgets command plus a shortcut binding.
- **Popout:** `PopoutShell` `PANEL_COMPONENTS` has no `widget` entry ("Unknown panel"). `dockBackAllPopouts` drops the widget params, so the panel shows "Widget not available" titled "Widget". `WidgetPanel` should derive `widgetId` from `parsePanelId`. The tab icon should come from `manifest.icon`.
- **Spec promise:** a gadget click focuses the widget's open panel.
- **SDK:** support multiple listeners with an unsubscribe for `onRefresh`/`onTheme`/`onCommand`; time out pending `request()` promises.
- Badge rules use first match (keep it, fix docs in WS3 docs card). `flyout.height` is capped at 400px — document it or lift the cap.
