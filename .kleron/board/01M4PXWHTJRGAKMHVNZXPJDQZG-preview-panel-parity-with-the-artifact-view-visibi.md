---
taskId: 01M4PXWHTJRGAKMHVNZXPJDQZG
title: >-
  Preview panel parity with the Artifact view: visibility, bounds, overlays,
  pop-out
status: in-review
priority: high
labels:
  - renderer
  - preview
  - bug
  - ui
workstream: WS18
workstreamId: WS18-9
effort: medium
order: 152
created: '2026-10-12T02:08:24.397Z'
updated: '2026-10-12T15:07:53.779Z'
---
**Agent:** _tbd_ (effort: medium) · fix the glitching: the native preview view should sit exactly in its panel, and only when the panel is visible.

**Goal:** The preview view never paints over another tab, a menu, a modal or a popped-out window. It follows its panel through every layout change and disappears when its session goes away. The Preview and Artifact panels share one implementation of this, not two.

### Scope
- **Shared machinery (D9).** `useArtifactView.ts` already solves this. Extract its overlay plumbing into one composable that both panels use (or use `useArtifactView` directly if its session coupling allows):
  - bounds dedupe, rAF batching, and a heartbeat for moves that don't resize (sash drags, a neighbouring group closing) (R2)
  - visibility from dockview `isVisible` / `onDidVisibilityChange` (R1)
  - zero size treated as hidden (R6)
  - a single visibility owner, with `useWebviewScreenSwap({ manageVisibility: false })` (R4)
  - refusal to mount in a pop-out (R5)

  Don't keep a second copy of the logic.
- **`PreviewPanel.vue`.**
  - Take dockview `params.api` for visibility.
  - Hide the old session's view on session change, session removal and active-repo switch. The branch at `:655-657` is empty today (R3).
  - Pop-out: show a `PanelEmpty` refusal, as the Artifact panel does.
- **States (R7, G3).**
  - Add a `sleeping` overlay with a **Wake** action that calls `previewWake`. The API is already exposed; today Restart spawns a fresh server.
  - Show an error state when a start throws before any session exists.
- **Errors (R8).** `notifyError` on start, config-switch and navigate failures. Play with no project open shows a toast instead of returning silently (`:511-512`).
- **R9.** Confirm that the picker throws after the last `usePreview()` dispose nulls the bridge (`usePreview.ts:289-299`). Either keep the bridge alive or fail with `notifyError`.
- **R10.** Replace the scoped CSS (`:713-752`) with Nuxt UI utilities, and use `PanelEmpty` for every empty and error state.

### Verify
In the user's dev instance from the main checkout, with kleron-site active. Kleron's own UI can't be previewed, so an agent can't screenshot these checks.
- Background the Preview tab behind a sibling tab in the same group: the view is hidden.
- Drag a sash that moves but doesn't resize the preview: the view follows. Close a neighbouring group: it follows.
- Open the toolbar dropdown, the command palette and a modal, both while ready and *during* the transition to ready: the native view is never on top.
- Pop the panel out: the refusal message shows.
- Stop the session: no view lingers. Switch the active repo: the old view is gone.
- `appearance.uiScale` ≠ 1: the view stays aligned.
- Re-check on macOS together with `01KV8HJC1PG9APMTNVYQSY5454`.
- `npm run lint && npm run typecheck`.

### Spec alignment
[[spec-preview-hardening]] §2.3, decision D9, findings R1–R10 and G3.

### Lifecycle / sign-off
No deps. Parallel-safe with WS18-6. Blocks WS18-7, whose reveal flow relies on honest visibility reports. Touches `useArtifactView.ts`, so re-verify the Artifact panel too. Branch `ws18/preview-panel-parity`.
