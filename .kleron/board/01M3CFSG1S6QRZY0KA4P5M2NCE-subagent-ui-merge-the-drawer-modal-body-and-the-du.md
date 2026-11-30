---
taskId: 01M3CFSG1S6QRZY0KA4P5M2NCE
title: >-
  subagent UI: merge the drawer/modal body and the duplicated capping and status
  helpers
status: in-review
priority: low
labels:
  - chat-ui
  - subagents
  - dry
workstream: WS25
workstreamId: WS25-12
effort: medium
order: 4
created: '2026-09-25T14:33:58.060Z'
updated: '2026-11-29T19:47:14.295Z'
---
## Status (2026-11-27 hygiene pass)

**Already landed (PR #117):** shared status icons via `composables/useSubagentStatus.ts`, used by `ChatSubagentDrawer.vue` and `agents/SubagentRow.vue`.

**What's left:**
- Item 1: one shared pane/body for `ChatSubagentDrawer.vue` and `SubagentModal.vue`. Both still wire `SubagentHeaderMeta` and `useSubagentStatus` separately.
- Item 2: `SubagentDetail.vue` still hardcodes `MAX_VISIBLE_ACTIVITY = 5` and ignores `chat.tools.maxVisibleCalls`. Reuse `capRoundGroups` (`useMessageSegments.ts`) or the same capping as `RoundCardList.vue`.
- Item 6: the inline copy-feedback timer in `SubagentDetail.vue`.
- Items 4 and 5 were not re-checked.

Duplication in the subagent views. There is no performance cost; this is maintenance and drift.

## Status (2026-09-25)

Items 3, 4 and 5 are done in `154632da` (shared status icons, readable model names in tab labels, the store getter). Still open: **1** (one pane for drawer and modal), **2** (one capping helper, which also makes SubagentDetail respect `chat.tools.maxVisibleCalls`), and **6** (`useCopyFeedback`).

## Work

1. **One pane for drawer and modal.** `ChatSubagentDrawer.vue:53-104,150-187` and `SubagentModal.vue:9-71` share the same script and template: the task/steps computeds, the `useSubagentStatus(...)` call, `SubagentHeaderMeta` with 7 pass-through props, and `SubagentDetail` or a "no longer tracked" message. The modal is still in use, as the drawer's pop-out and from `AgentRunCard`. Extract a `SubagentPane.vue`, or a `useSubagentView(convId, taskId, visible)` composable, and have both wrap it.
2. **One capping helper.** `RoundCardList.vue:97-145` and `SubagentDetail.vue:224-239` implement the same "first N, plus the active item, plus Show all" logic. SubagentDetail hardcodes 5 and ignores the `chat.tools.maxVisibleCalls` setting. Put a pure `capVisible(items, max, activeIdx, showAll)` next to `subagentTabs.ts`, use it in both, and test it. The logic currently lives inside the SFCs and is untested; `roundCardList.test.ts` only covers `groupRoundParts`.
3. **Status icons in one place.** The status → icon choice is written inline 3 times (`ChatSubagentDrawer.vue:162,169-174`, `AgentRunCard.vue:184-186`), and the two drawer versions disagree. Add `SUBAGENT_STATUS_ICONS` next to `SUBAGENT_STATUS_LABELS` / `SUBAGENT_STATUS_COLORS` in `useSubagentStatus.ts`.
4. **Model label.** `subagentTabs.ts:71-73` shows the raw model and skips `displayableModel()`, so tab tooltips can show `inherit` or `MODEL_PLACEHOLDER_*`.
5. **Store getter.** `AgentRunCard.vue:343-347` re-implements `backgroundTasksStore.subagentsFor(convId)`. Use the getter. Its `subagentModel` (`:298-300`) repeats the `displayableModel` chain; export a pure helper.
6. **Copy button.** `SubagentDetail.vue:161-172` copies `AgentMessage.vue:169-180`'s copied-state timer. Add a `useCopyFeedback(ms)` next to `utils/clipboard.ts`, and clear the timer on unmount.

## Verification

`npx vitest run src/renderer/src/components/chat src/renderer/src/composables`, then `npm run lint && npm run typecheck`. Live: the drawer, the modal pop-out and the Agents-panel modal all look and behave the same.

Report: findings C1, C2, C5, C6, C7.
