---
taskId: 01M4PXX8SN2JJMY56FA8T63HHS
title: >-
  Preview performance pass: idle IPC, hidden-view capture, Network domain,
  Insights batching
status: in-review
priority: medium
labels:
  - main
  - renderer
  - preview
  - perf
workstream: WS18
workstreamId: WS18-11
dependsOn:
  - 01M4PXWZN236Z0HHA6TGDS3CWJ
effort: medium
order: 150
created: '2026-10-12T02:08:47.920Z'
updated: '2026-10-12T14:47:44.083Z'
---
**Agent:** _tbd_ (effort: medium) · cut what the preview costs while it sits idle, and measure the result.

**Goal:** An idle, ready preview costs close to nothing in IPC, CPU and memory, and a hidden preview re-shows without lag. Each change is backed by before/after numbers recorded on this card.

### Scope
- **F1.** Only call `emitChanged` when something actually changed, and drop the base64 `lastScreenshot` from routine `session:changed` payloads. Today the whole session, JPEG included, is cloned every 5 s (`PreviewSessionManager.ts:1504-1506`, `:1538-1551`). Send frames on a separate event or fetch them on demand.
- **F2.** Run retention capture only when the view is visible and ready (`:1523-1528`). Hidden captures can hang to their timeout. Consider capturing on hide instead: the last visible frame is the one the crashed state wants.
- **F3.** Measure the always-on `Network.enable` cost, page cache included. Then settle spec Q2: always on (keeps history) or lazy on the first `kleron_preview_network` call. Builds on WS18-10's domain refcount.
- **F4.** Batch Insights IPC with a short flush window instead of one message per console line or network step (`InsightsBridge.ts:461-473`). Reuse an existing batching helper if one exists (check the chat stream path first).
- **F5.** Set the background-throttling policy deliberately in `webPreferences`, and measure re-show lag with and without it.
- **F6.** Only call `DOM.describeNode` from the picker when the hovered node changes (`picker.ts:263-273`).

### Verify
Record before/after numbers on this card for:
- IPC messages per second with an idle ready preview
- renderer and main CPU while idle
- main memory over 30 minutes
- time to re-show after the tab has been backgrounded

Plus `npm run lint && npm run typecheck`.

### Spec alignment
[[spec-preview-hardening]] findings F1–F6, open question Q2.

### Lifecycle / sign-off
Depends on WS18-10. Branch `ws18/preview-perf`.
