# Phase X WS-C — Element picker mode (Overlay.setInspectMode + PickerHud)

**Branch:** `phasex/wsc-element-picker` → `main` (stacks on `phasex/wsc-resolve-editable-ancestor`)
**Card:** [Implement element picker mode (Overlay.setInspectMode) + PickerHud in command strip](https://www.notion.so/33c735a359b28105a3d9f7e6c18b80b6)
**Phase:** Phase X — Builder Mode (sub-phase X.1, WS-C: CDP Bridge & Selection Store)

## Summary

Wires the WS-C element picker end-to-end — activation via `Ctrl+I` (resolved OQ-1) or command-strip button, CDP-driven hover + pick via `Overlay.setInspectMode(searchForNode)`, main-side event subscription, typed envelope IPC, and the command-strip `PickerHud.vue` widget. Every picker visual is painted by Chrome's own devtools overlay inside the preview's painting pipeline — no Vue-side chrome over the canvas, per charter §2.3.

- **`PreviewSessionManager.onCdpEvent`** — Narrow, typed subscription surface that fills the WS-C contract gap promised by WS-A ("a picker event source"). Single listener, returns unsubscribe, guarded against destroyed views. Fills the gap without leaking the private `WebContentsView` handle.
- **`PickerController` (`src/main/builder/picker.ts`)** — Per-session state machine that enables `DOM` + `Overlay` domains, subscribes via `onCdpEvent`, calls `Overlay.setInspectMode` with `searchForNode`, and translates `Overlay.inspectNodeRequested` → pick / `Overlay.nodeHighlightRequested` → hover. Auto-exits picker mode on the first pick (resolved OQ-2 — multi-pick deferred). Multi-session safe via a `Map<sessionId, PickerState>` so parallel BUILD tabs don't trample each other's listeners.
- **Envelope-based inspector IPC (`src/main/ipc/builderInspectorIpc.ts`)** — Registers `builder:picker:enter/exit`, `builder:inspect:node`, and `builder:inspect:resolveEditable` handlers. Every request is wrapped in a `BuilderIpcEnvelope` and unwrapped into a `BuilderIpcResult<T>`; errors never throw across the IPC boundary — they're classified via `toBuilderError` and returned as `{ ok: false, error }`. The handler adapts the manager's `sendCommand` into a `CdpSession` for the CDP wrappers and resolver.
- **`PickerHud.vue`** — Command-strip widget (not overlaid on canvas). Toggle button with keyboard shortcut hint, hover readout while picking, minimal converged-selection badge post-pick. Reads directly from the builder store via `storeToRefs` — `useBuilder()` is called once at the parent `Build.vue` level, not per-HUD-mount, so subscriptions don't multiply.
- **`Build.vue` integration** — Computes `activeSessionId` from the current project's ready preview session, passes it to `useBuilder({ activeSessionId })` so the store's active session tracks the preview lifecycle automatically. Registers `Ctrl+I` (resolved OQ-1, avoids the `Ctrl+Shift+P` command-palette collision) via `defineShortcuts` and `ESC` → exit picker while picking. Mounts `PickerHud` inside the existing command-strip row next to `BuildRunButton`.
- **`useBuilder` accepts `activeSessionId`** — New `UseBuilderOptions` with an optional `MaybeRefOrGetter<string | null>` lets callers bind the store's active session without reaching into the store directly. A reactive watch calls `setActiveSession` on every change so the store clears selection + exits picker mode on every session swap.
- **`builder.picker.toggle` shortcut** — Added to `src/shared/shortcuts.ts` with default `ctrl_i`. Scoped to the BUILD view via the existing Phase 2.75 shortcut system.

## Commits

1. **feat(builder): add resolveEditableAncestor walk-up resolver** — (from the stacked `phasex/wsc-resolve-editable-ancestor` branch; the PR for this lives at [`phasex-wsc-resolve-editable-ancestor`](./phasex-wsc-resolve-editable-ancestor.md)).
2. **feat(builder): add element picker mode (CDP Overlay + PickerHud)** — Wires `onCdpEvent`, the `PickerController`, the envelope IPC handlers, `PickerHud.vue`, the `Build.vue` integration with shortcut + session binding, the `UseBuilderOptions` surface on the composable, and the shortcut registry entry.

## Files Changed

- `src/main/builder/PreviewSessionManager.ts` — Adds `onCdpEvent(sessionId, listener)` method that attaches a filtered Electron `debugger.on('message', ...)` handler and returns an unsubscribe function. Throws on missing session / destroyed view / detached debugger.
- `src/main/builder/picker.ts` — New. `PickerController` class, `PickerEventSink` interface, `PickerError` wrapper. Handles enter/exit lifecycle, CDP domain enables, event subscription, pick auto-exit, hover-to-backendNodeId conversion via `DOM.describeNode`.
- `src/main/ipc/builderInspectorIpc.ts` — New. `registerBuilderInspectorHandlers` with envelope/result plumbing, `buildCdpSession` helper (fuses `PreviewSession` + closured `sendCommand`), picker event sink that fans `onHover` / `onPick` out as `BUILDER_CHANNELS.PICKER_HOVER` / `BUILDER_CHANNELS.PICKER_PICK` push events. Cleans up picker state on `session:crashed`.
- `src/main/index.ts` — Imports and calls `registerBuilderInspectorHandlers(() => mainWindow)` alongside the existing `registerBuilderPreviewHandlers`.
- `src/renderer/src/components/build/PickerHud.vue` — New. Reads `pickerActive` / `pickerHoverNodeId` / `selection` / `activeSessionId` / `lastPickerError` from the store. Toggle button, hover readout, converged badge. No absolute positioning (charter §2.3 compliance).
- `src/renderer/src/composables/useBuilder.ts` — Adds `UseBuilderOptions` with `activeSessionId: MaybeRefOrGetter<string | null>`; installs a reactive watch that calls `store.setActiveSession` on every change.
- `src/renderer/src/views/Build.vue` — Computes `activeSessionId` from ready preview sessions for the current project, calls `useBuilder({ activeSessionId })`, registers `Ctrl+I` and `ESC` shortcuts via `defineShortcuts`, mounts `PickerHud` in the command-strip row.
- `src/shared/shortcuts.ts` — Adds `'builder.picker.toggle'` to the `ShortcutAction` union with default `'ctrl_i'`.

## Test Plan

- [ ] Open a Vue/Vite project, click Run, wait for the preview `status === 'ready'`.
- [ ] Press `Ctrl+I` — verify the PickerHud button flips to the active state and Chrome's inspect-mode overlay appears inside the preview.
- [ ] Hover elements in the preview — verify Chrome's own highlight + tag label render, painted by the browser itself. Confirm the hover readout in the command strip updates.
- [ ] Click the command-strip "Pick element" button (not the shortcut) — verify the same activation flow.
- [ ] Click an element with a source binding — verify the picker exits automatically and the converged badge renders in the command strip.
- [ ] Press `Ctrl+I` again to re-enter picker mode, then press `ESC` — verify the picker exits without picking.
- [ ] Visually confirm no Vue-side overlay paints over the preview's pixels at any point during hover, click, or exit (charter §2.3 compliance review).
- [ ] Switch the current project to a different worktree with its own preview session — verify the picker rebinds to the new `activeSessionId` and the previous selection is cleared.
- [ ] Crash the preview's dev server mid-pick — verify the PickerController's `forget(sessionId)` clears state and a re-entered session starts fresh.
- [ ] Verify Monaco does not steal `Ctrl+I` while the BUILD view is active — the shortcut should only fire when BUILD has focus.
- [ ] Confirm `npm run typecheck && npm run build` pass clean.
