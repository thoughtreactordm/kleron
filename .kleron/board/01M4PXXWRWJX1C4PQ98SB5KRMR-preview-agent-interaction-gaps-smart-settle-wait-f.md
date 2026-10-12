---
taskId: 01M4PXXWRWJX1C4PQ98SB5KRMR
title: >-
  Preview agent interaction gaps: smart settle, wait_for, press/hover/scroll,
  insertText, viewport
status: in-progress
priority: low
labels:
  - main
  - preview
  - mcp
  - cdp
  - agents
  - feature
workstream: WS18
workstreamId: WS18-13
dependsOn:
  - 01M4PXVS7DPQVXJB01EAJBZC4N
  - 01M4PXWZN236Z0HHA6TGDS3CWJ
effort: medium
order: 0
created: '2026-10-12T02:09:08.375Z'
updated: '2026-10-12T15:34:19.030Z'
---
**Agent:** _tbd_ (effort: medium) · give agents the interaction primitives the self-review loop keeps missing.

**Goal:** Agents can wait for the right moment instead of sleeping, use the keyboard and hover, type quickly, and check responsive layouts. Waits after actions stop burning a fixed timeout on single-page apps.

### Scope
- **Smart settle.** Replace the load-or-timeout settle (`PreviewSessionManager.ts:881-887`) with "load, or DOM quiet plus the next paint".
  - Use `Page.lifecycleEvent` (`networkAlmostIdle`) and/or a small internal rAF + MutationObserver probe. The probe is internal plumbing, not the gated evaluate tool.
  - Applies to navigate, click, type and screenshot. Today SPA clicks always burn 1.5 s and screenshots 600 ms (`previewInput.ts:35-37`).
- **`kleron_preview_wait_for({ selector?, text?, networkIdle?, timeoutMs })`** in the observe tier. This is the `wait_stable` deferred in WS18-4 and WS18-5.
- **`kleron_preview_press({ key, modifiers? })`**, **`kleron_preview_hover({ selector })`** and **`kleron_preview_scroll({ selector?, dy })`** in the input tier.
- **`type`:** use `Input.insertText` for plain text (the wrapper already exists at `cdp-wrappers.ts:683-687`) and per-key events only for special keys. Add an optional `clear` flag.
- **`kleron_preview_viewport({ width, height, deviceScaleFactor?, mobile?, reset? })`** via `Emulation.setDeviceMetricsOverride`, in the observe tier.
- For every new tool, decide its gate and its curated-set entry per [[spec-agent-driven-preview]] §9, and record the call in the spec.

### Verify
- kleron-site: click a nav link and the tool returns as soon as the route has painted, not after 1.5 s.
- `wait_for` a lazily rendered element.
- Tab through a form with `press`. A hover menu opens with `hover`.
- Typing 200 characters is fast.
- A 375 px viewport renders the mobile layout, and `reset` restores it.
- Electron-free tool tests.
- `npm run lint && npm run typecheck`.

### Spec alignment
[[spec-preview-hardening]] finding G6, extending [[spec-agent-driven-preview]] §3.

### Lifecycle / sign-off
Depends on WS18-7 (shares `kleron-tools/preview.ts`) and WS18-10 (CDP domain helpers). Branch `ws18/preview-interaction`.
