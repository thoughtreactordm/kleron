---
taskId: 01M7WQVF0MR95JSTH5ARMVXNRG
title: 'Widget hardening: fs.list cap, builtin id clash error, poppable panel widgets'
status: done
priority: medium
labels:
  - p1
  - hardening
workstream: WS3
workstreamId: WS3-13
branch: vivi/ws3-13-widget-hardening-fs-list-cap-builtin-id-3
prUrl: 'https://github.com/thoughtreactordm/kleron/pull/14'
order: 24
created: '2026-11-20T15:05:29.362Z'
updated: '2026-12-06T22:07:57.141Z'
---
Spec: [[spec-widget-sdk-inspectors]] (P1, §4.5). Overlaps [[spec-security-hardening]] SEC-9.

Small fixes to the v1 widget host. The `kleron-widget://` Origin check is **not** here; it lands once, in the security spec's SEC-3 card.

## Scope
- `fs.list` in `src/main/services/widgets/widgetCapabilities.ts`: cap the result count (read and write already cap at 5 MB). Return a `truncated` flag rather than failing.
- Builtin id collisions (`clock`, `todo`, `pokemon`): a reserved id becomes a discovery error that names the clash in Settings → Widgets, not a silent skip.
- Panel widgets can pop out: add the widget host to `PopoutShell.vue` `PANEL_COMPONENTS`, drop the widget case from `withHostingLimits` in `stores/layout.ts`. Keep **one iframe per widget**, moving with the panel (don't create a second one).
- Document the trust boundary in [[panel-widgets-api-design]]: main re-derives grants from its registry but trusts the renderer-supplied `widgetId`; the renderer checks `event.source`, origin and id.

## Done when
- Unit tests for the `fs.list` cap and the reserved-id error.
- A panel widget pops out and back with its state intact (one iframe, verified in the dev instance).
