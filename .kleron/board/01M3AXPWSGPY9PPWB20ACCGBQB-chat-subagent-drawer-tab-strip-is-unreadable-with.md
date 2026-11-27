---
taskId: 01M3AXPWSGPY9PPWB20ACCGBQB
title: 'chat: subagent drawer tab strip is unreadable with many agents'
status: done
priority: medium
labels:
  - chat-ui
  - subagents
workstream: WS21
workstreamId: WS21-17
effort: medium
order: 43
created: '2026-09-24T23:58:44.005Z'
updated: '2026-11-27T15:50:45.624Z'
---
**With many subagents, the drawer's tab strip collapses into a row of identical bot icons labelled "D…".**

The user reported this on 2026-09-24 with a screenshot showing about 25 tabs. No tab is distinguishable, and the active one can't be found at a glance.

## Cause

`src/renderer/src/components/chat/ChatSubagentDrawer.vue:15-25` renders a `UTabs` (`variant="pill"`, `size="xs"`) with one item per `availableTasks` entry (`tabItems`, lines 125-131).

That list is **every** delegate job and subagent the conversation has ever run, finished or not. This morning's `git status` delegate test jobs still sit beside a Code Reviewer that's running now. `ui.list: 'overflow-x-auto'` is set, but the triggers shrink to fit instead of overflowing, so every label truncates.

## Work

Nuxt UI first, no custom CSS. Check `UTabs`, `USelectMenu`, `UDropdownMenu` and `UTooltip` in the Nuxt UI MCP before writing.

- Show **running tasks plus the most recent few** as tabs. Put everything else behind a "History (N)" `UDropdownMenu` / `USelectMenu` at the end of the strip, grouped by status.
- Make tabs readable:
  - triggers that don't shrink
  - a label max-width with `truncate`
  - a tooltip with the full title, role and model
- Make labels distinguishable. Most currently read "Delegate (…)", so lead with the role or title and show the model or job id as secondary text.
- Keep the selected task's trigger scrolled into view.
- Check the related mislabel from the Gemini session screenshot: the header strip showed an old "Delegate (antigravity:…): Run exactly one shell command…" entry beside the running Code Reviewer.

## Test

- **Unit:** the tab/history split. Running tasks always go in tabs, the cap is respected, the history count is correct, and the selected task is always reachable.
- **Visual:** use the Kleron preview tools on a conversation with 25+ tasks. Take screenshots before and after, and confirm there are no console errors.

## Resolution (2026-11-27)

Landed in `16ee0c0f`: running and recent tasks get truncated tabs in `ChatSubagentDrawer.vue`, and the rest move to a `History (N)` dropdown. Closed in the 2026-11-27 ticket hygiene pass.
