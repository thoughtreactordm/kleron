---
taskId: 01M6H6H6RXP2AYGN004594E6DA
title: Toast placement that avoids Preview/Artifact native views
status: in-progress
priority: medium
labels:
  - 0.27.1
  - renderer
  - preview
  - notifications
workstream: WS34
workstreamId: WS34-5
dependsOn:
  - 01M6H6GCWQP39R54VD7WWY8XC8
order: 0
created: '2026-11-03T17:15:26.874Z'
updated: '2026-11-06T04:56:06.788Z'
---
Spec: [[spec-notifications]] §3.5, decision N8.

**Problem:** Preview and Artifact `WebContentsView`s draw above the DOM, so toasts under them are invisible. `useOverlayObserver` never sees toasts:
- The toaster viewport is moved to `<body>` once, at app mount, before the observer starts.
- Toasts (`<li role="alert" data-state="open">` in an `<ol role="region">`) match none of `OVERLAY_SELECTOR`.

### Scope
1. **Rect registry.** `useNativeViewOverlay.ts` publishes a module-level reactive map of session id → rect while each view is showing. This is not a new store; it lives in the composable that already measures the rect.
2. **Corner choice** (pure function, unit-tested). App.vue's `toasterConfig` takes `notifications.toastPosition` as the preferred corner. It tries preferred, then mirrored horizontally, then mirrored vertically, then diagonal, and takes the first whose toast region (about 400px wide by a third of the viewport tall) doesn't intersect a visible native rect. It decides when the toaster goes from empty to non-empty and holds that corner while any toast is open, so open toasts never jump.
3. **Overlap freeze (fallback).** `useOverlayObserver` queries the toaster viewport directly and exposes the bounding rects of open toasts. `useWebviewScreenSwap` gets an optional extra swap reason (a ref). `useNativeViewOverlay` sets it when an open toast intersects its own area, and the 250ms heartbeat re-checks as toasts stack and animate. Menus and modals keep their global behaviour.

Before starting, inspect the live toaster DOM (Reka `ToastViewport` / `ToastRoot` attributes) rather than assuming selectors.

### Done when
- With a Preview docked bottom-right and the toast position at bottom-right, toasts appear bottom-left and the preview stays live.
- When every corner is covered, only the overlapped view freezes, and it comes back when the toast closes.
- `npm run lint && npm run typecheck` pass. The user verifies in their dev instance; preview tools can't render Kleron's own UI.
