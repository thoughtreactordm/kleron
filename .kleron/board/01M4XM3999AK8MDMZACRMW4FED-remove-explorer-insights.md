---
taskId: 01M4XM3999AK8MDMZACRMW4FED
title: Remove Explorer Insights
status: in-review
priority: medium
labels:
  - explorer
  - cleanup
workstream: WS29
workstreamId: WS29-1
order: 0
created: '2026-10-14T16:32:00.295Z'
updated: '2026-10-22T16:51:47.072Z'
---
Spec: [[spec-explorer-overhaul]] (D1).

Remove the AI filter that throws `Invalid response: missing showOnly array`.

- Delete `src/renderer/src/components/InsightsPopover.vue` and `src/renderer/src/stores/insights.ts`, plus the toolbar button in `FileExplorer.vue`.
- Remove the `showOnly`/`highlight` visibility logic in `FileTreeNode.vue` (~L280–295).
- Remove the `insights` entry from the per-feature Ollama model overrides (metadata.ts ~L1863, along with its schema/type/settings UI).
- **Keep** the InsightsPanel (preview console/network/storage), `insightsFeed.ts`, `insights.defaultTab` and `panels.enabled.insights`. Confirm `insightsFeed.ts` doesn't import `stores/insights.ts`.
- Check whether `insights.toggle` (Ctrl+Shift+I, `commands.ts:1177`) targets the panel or the popover. Remove it only if it's the popover.
- Migration: drop any persisted saved views quietly.

Done when: no references to the Explorer Insights remain, the InsightsPanel works unchanged, and lint plus typecheck pass.
