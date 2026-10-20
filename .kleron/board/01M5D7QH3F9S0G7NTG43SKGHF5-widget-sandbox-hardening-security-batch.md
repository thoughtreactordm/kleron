---
taskId: 01M5D7QH3F9S0G7NTG43SKGHF5
title: Widget sandbox hardening (security batch)
status: in-progress
priority: high
labels:
  - security
  - widgets
workstream: WS3
workstreamId: WS3-8
order: 124
created: '2026-10-20T18:03:43.085Z'
updated: '2026-10-20T18:03:43.085Z'
---
From the 2026-10-20 widgets API audit (batch 1 of 4). Branch: `0-26-x/panel-widget-css-token-reads`, alongside the theming fix (6fec823b).

## Fixes
- **Symlink escape (high).** `confineToDir` (`pathConfine.ts`) is lexical only, and nothing calls `realpath`/`lstat`. A widget folder shipping `data -> ~` gets `fs.widget` read/write over home; `assets/k -> ~/.ssh/id_ed25519` is served to the widget and can be exfiltrated via its `network` allowlist. Resolve real paths for both the asset jail (`resolveWidgetAsset`) and the data jail (`resolveWidgetDataPath`), and refuse anything that resolves outside.
- **`widgets:openExternal` (med).** The Settings "Source" link passes manifest `url` straight to `shell.openExternal` (`widgetHandlers.ts:87`). Allow http(s) only, using a parsed URL.
- **`isAllowedExternalUrl`** is a regex; parse with `new URL` and check `protocol`.
- **Malformed `%`** in a widget URL throws out of `serveWidgetRequest` (`decodeURIComponent`, `widgetProtocol.ts:84`). Return 400 instead.
- **Manifest validation gaps:** `trigger` is required by the type but unvalidated (a manifest without it crashes `WidgetSlot`). `refresh.interval` has no floor (`1` = postMessage flood). Permission values are not type-checked.
- **`widget:setData`:** accept plain objects only, skip `__proto__`, cap size. Also cap `fs.write` / `fs.read` size.
- **Headers:** `X-Content-Type-Options: nosniff` on all widget responses.

## Done when
Unit tests cover symlink rejection (asset + data), URL checks, malformed-percent → 400, and manifest validation of trigger/refresh/permission types. `npm run lint && npm run typecheck` clean.
