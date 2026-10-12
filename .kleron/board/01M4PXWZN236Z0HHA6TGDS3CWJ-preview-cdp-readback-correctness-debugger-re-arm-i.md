---
taskId: 01M4PXWZN236Z0HHA6TGDS3CWJ
title: >-
  Preview CDP readback correctness: debugger re-arm, Insights timestamps, domain
  ownership
status: in-review
priority: medium
labels:
  - main
  - preview
  - cdp
  - bug
  - insights
workstream: WS18
workstreamId: WS18-10
dependsOn:
  - 01M4PXW59CH6J03K56J4HTNAEJ
effort: medium
order: 149
created: '2026-10-12T02:08:38.557Z'
updated: '2026-10-12T14:47:43.708Z'
---
**Agent:** _tbd_ (effort: medium) · console, network, screenshots and the inspector should keep working across reloads, and report accurate data.

**Goal:** Every CDP consumer (agent readback, Insights, picker/inspector) survives a debugger re-attach and captures the first document's events. Consumers never disable domains another one needs, and their data (timestamps, line numbers, redirects, screenshot scope) is correct.

### Scope
- **Attach before load (D10, E10).** In `mountSessionView`, create the view, attach the debugger and let consumers enable their domains, *then* call `loadURL`. Today the attach comes after `loadURL` (`PreviewSessionManager.ts:1303-1396`), so first-document console and network events are lost. Keep the rule that a session only becomes `ready` once its view exists.
- **Attach epoch (D10, E1).**
  - Bump a `debuggerEpoch` on the session (or emit `session:debugger-attached`) on every attach and re-attach, including the `did-finish-load` re-attach at `:1364-1372`.
  - Readback (`previewReadback.ts:72-76`), Insights (`InsightsBridge.ts:156`) and the picker re-arm when the epoch changes.
  - First log whether Electron really detaches on reload/HMR, and record the answer in the card. The epoch fix stands either way.
- **E2: timestamps.** `cdpTimestampToMs` multiplies by 1000 on Runtime events, which are already epoch ms (`InsightsBridge.ts:302`, `:331`, `:561`). Convert per event type: Runtime is epoch ms; Network uses `wallTime` for absolute times and its monotonic clock only for durations.
- **E3.** Call `InsightsBridge.destroy(sessionId)` on stop, crash, fail and view dispose. It has no caller today (`:236-247`).
- **E4.** Send `CSS.enable` (after `DOM.enable`) before computed-style reads, and fix the comment at `cdp-wrappers.ts:387-388`.
- **E5: domain ownership.** Add one refcounted helper on the manager, `enableDomain(sessionId, domain, owner)` / `disableDomain(...)`, so no consumer can disable a domain another one needs. Replace the ad-hoc `isCollecting` check (`InsightsBridge.ts:214-220`). Reuse this helper; don't add a second registry.
- **E6.** A timed-out full-page screenshot either errors or says plainly in the result text that it fell back to the viewport (`previewScreenshot.ts:81-84`).
- **E7.** The encode ladder must end ≤ 1 MB or return an error (`screenshotEncoding.ts:60-74`).
- **E8.** Keep line 0 and convert line numbers to 1-based consistently (`previewReadbackBuffer.ts:267-268`).
- **E9.** On `requestWillBeSent` with a `redirectResponse`, close the previous row instead of orphaning it (`previewReadbackBuffer.ts:117-134`, `InsightsBridge.ts:337-342`).
- **E11.** Reset the picker state on navigation (`previewInspectorIpc.ts:167-169`).

### Verify
- Electron-free tests for timestamp conversion, redirect handling, line numbers and domain refcounting.
- kleron-site: a `console.error` during first load shows up in both `kleron_preview_console` and Insights.
- After an HMR full reload, console and network keep flowing to both consumers.
- Inspector computed styles are non-empty.
- The Insights feed interleaves console and network entries in true time order.
- Closing the Insights panel doesn't blind the agent's network tool.
- `npm run lint && npm run typecheck`.

### Spec alignment
[[spec-preview-hardening]] decision D10, findings E1–E11.

### Lifecycle / sign-off
Depends on WS18-8 (both edit mount/attach in `PreviewSessionManager.ts`). Blocks WS18-11 and WS18-13. Branch `ws18/preview-cdp-fixes`.
