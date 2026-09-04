---
taskId: 01M1KWD177PXY08BSKDQQYWGE9
title: 'Sandbox + capability bridge — kleron-widget://, origin lock, main dispatcher'
status: in-progress
priority: high
labels:
  - widgets
  - sandbox
  - api
workstream: WS3
workstreamId: WS3-3
dependsOn:
  - 01M1KWCRS0DR9X01XQAXADCASY
agent: claude-opus-4.8
effort: high
order: 1
created: '2026-09-03T14:57:38.534Z'
updated: '2026-09-04T00:25:16.484Z'
---
**Agent:** _tbd_ (effort: high) · [[panel-widgets-api-design]] Q4 + Q5. Replaces `srcdoc` iframes with a privileged origin and a main-process capability dispatcher.

**Goal:** External widgets load from `kleron-widget://<id>/` in a sandboxed iframe (`allow-scripts allow-same-origin`). Bridge messages are origin-checked. Privileged work runs in main, deny-by-default.

### Scope
- New `src/main/services/widgets/widgetProtocol.ts` — clone `src/main/services/artifacts/artifactProtocol.ts`. Register `kleron-widget` as privileged `standard+secure+supportFetchAPI+corsEnabled` **before** `app.whenReady()`. Handler jails reads to `~/.kleron/widgets/<id>/`. Serve `__kleron.js` (SDK). Attach CSP from `permissions.network` (`default-src 'self'`; empty network = no remote `connect-src`).
- `src/main/ipc/widgetHandlers.ts` — add `widgets:call` dispatcher. v1 methods: `fs.read`/`write`/`list` (jail `.../<id>/data/`), `settings.get` (allowlist = `kleron_change_settings` safe keys: appearance.colorMode/primaryColor/secondaryColor, editor.fontSize/fontFamily/tabSize/formatOnSave), `shell.openExternal` (**http(s) only** — today `:42-44` forwards any string). Unknown name → `{ ok:false, error:'denied' }`.
- `src/shared/widgets.ts` — extend `WidgetPermissions` with `contextCards?`, `fs.widget?`, `settings.read?`. Rewrite `WidgetBridgeMessage` / `WidgetHostMessage` to requestId-bearing `widget:request` / `host:reply` + keep `setData` / `ready` / `host:refresh` / `host:command` / add `host:theme`.
- `src/renderer/src/stores/widgets.ts:111-206` `registerExternal` — **delete `srcdoc` + `postMessage(..., '*')`**. `iframe.src = 'kleron-widget://' + id + '/'`. `sandbox.add('allow-scripts'); sandbox.add('allow-same-origin')`. Message handler: drop unless `event.source === iframe.contentWindow` **and** `event.origin === 'kleron-widget://' + id`. Forward privileged `request` names over `widgets:call`. `contextCards.create` may stay renderer-side (existing `useContextCardsStore` path, `:142-173`) gated on the permission (default true).
- Preload: `widgetsCall(widgetId, name, args)` next to `widgetsDiscover` (`src/preload/index.ts:651-657`). Do **not** put this on the iframe; do **not** reuse `window.kleron.preview`.
- Theme: host pushes `host:theme` from the existing `useThemeSync` palette hex. Widgets must not scrape parent CSS.

### Out of scope (hard no in v1 — Q5)
- MCP pass-through, `fs.project`, settings writes, layout/`addPanel`, pty.
- WebContentsView / PreviewSessionManager (wrong weight; gadgets cannot be OS views). Artifact screenshot loop is WS14, not WS3.
- `panel` manifest / Dockview (WS3-4/5).
- Fail-closed folder validation beyond what WS3-2 added (WS3-6).

### Verify
- External widget iframe origin is `kleron-widget://<id>`, not `srcdoc` / `null`.
- `postMessage` from some other origin is ignored.
- `fs.read('../other-widget/x')` and `settings.get` of a non-allowlisted key return denied.
- `openExternal('file:///etc/passwd')` is denied; `https://` with the permission succeeds.
- Builtins still do not use an iframe.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends WS3-2 (`shared/widgets.ts` + `stores/widgets.ts`). Push → in-review. Design: [[panel-widgets-api-design]] Q4, Q5.
