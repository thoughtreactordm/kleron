---
taskId: 01M8R2PV1RYPJ8E5KF7QA4RNWA
title: >-
  Incremental streaming markdown, warm-space pause (TerminalTab WebGL,
  ChatUsageHUD, useNativeViewOverlay), HistoryPanel virtualization & DOM
  hotspots
status: in-review
priority: medium
labels:
  - hardening
  - perf
workstream: WS48
workstreamId: WS48-6
dependsOn:
  - 01M8R2N9TFX8RHFHYTF6W47HMK
order: 5
created: '2026-12-01T05:54:41.846Z'
updated: '2026-12-01T21:42:10.050Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream C → C3 (placeholder `PRF-6`, decision D6). Independent once WS47's chat-store card (`MOD-6`) lands.

## Scope
- **Incremental streaming markdown**: in `useMessageSegments.ts:442-460`, split a streaming `TextPart` into settled leading blocks (cached in `htmlCache`) and the active trailing block, so Shiki stops re-highlighting closed code fences at 60 fps.
- **Warm-space pause**: extend `useSpaceGrid()`:
  - `TerminalTab.vue` detaches its WebGL2 addons when `!grid.shown` and reattaches them when shown.
  - Pause the `ChatUsageHUD.vue:263` 1 s `setInterval` and the `useNativeViewOverlay.ts:259-263` heartbeat while hidden or veiled.
- **DOM and reactivity**:
  - Virtualize `HistoryPanel.vue:71-86` with `@tanstack/vue-virtual`.
  - Replace the O(N) recursive `original()` lookup in `FileNavTree.vue:230-240` with an ID `Map`.
  - Defer `<UContextMenu>`/`<UTooltip>` in `AgentMessage.vue:13,85-119`, and clear `msgCopyTimeout` on unmount.
  - Drop the ~25 `will-change` layers in `GeneratingIndicator.vue:126-130`.
  - Replace the deep `watch(runs)` in `stores/agentRuns.ts:819` with explicit `schedulePersist()` calls.

## Done when
- Switching to the Hub or a hidden space releases the terminal WebGL2 contexts and stops the `ChatUsageHUD` ticks.
- A streamed reply with several code fences renders the same as before.
- Lint, typecheck and tests pass.
