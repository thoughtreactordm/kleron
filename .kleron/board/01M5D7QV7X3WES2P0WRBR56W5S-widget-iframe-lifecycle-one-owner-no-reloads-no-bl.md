---
taskId: 01M5D7QV7X3WES2P0WRBR56W5S
title: 'Widget iframe lifecycle: one owner, no reloads, no blank panels'
status: in-progress
priority: high
labels:
  - widgets
  - human-verify
workstream: WS3
workstreamId: WS3-9
dependsOn:
  - 01M5D7QH3F9S0G7NTG43SKGHF5
order: 125
created: '2026-10-20T18:03:53.467Z'
updated: '2026-10-20T18:14:10.485Z'
---
From the 2026-10-20 widgets API audit (batch 2 of 4). Needs a GUI check in the dev app before merging (preview tools can't render Kleron).

## Bugs
- **Rich widgets never load until opened.** `registerExternal` only appends thin iframes to `document.body`; rich iframes stay disconnected, so no `setData`, badge or refresh until first open.
- **Flyout steals the iframe and destroys it.** `WidgetSlot.vue` appends the iframe into the popover; Reka unmounts popover content on close, taking the iframe with it. An open panel goes blank and never gets it back.
- **Disable only hides.** `toggleWidget` writes `widgets.enabled`; the refresh timer, listener and iframe keep running (builtin `setup` disposers too). `WidgetPanel`'s `v-if="!available"` destroys `hostEl` with the iframe inside; re-enable doesn't re-attach.
- **Reload blanks open panels** (`WidgetPanel` attaches only `onMounted`). A failed reload has already deleted every external widget and only `console.warn`s — must `notifyError`.
- **Status always `'active'`.** No ready timeout; an `index.html` missing `/__kleron.js` is silently dead. Set `error` and surface it in Settings → Widgets.
- `disposeAll` has no caller.

## Approach
One owner for iframe placement: every external iframe lives in a hidden body mount from registration. The panel and flyout borrow it and hand it back on close or unmount. Use `Element.moveBefore()` (Chromium 133+, Electron 39 = Chromium 142) so moves preserve the widget's JS state instead of reloading. Fall back to `appendChild` if it's missing.

## GUI check
- A rich widget's badge updates before it's ever opened.
- Panel and flyout both work, in either order, and the panel comes back after the flyout closes.
- Disable → enable and Settings → Reload leave an open panel working.
- Theme switch still repaints widgets in every home.
