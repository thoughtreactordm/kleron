---
taskId: 01M8SRW1C0JYPE4ZPPBRQHTMPT
title: Shared agent-message context menu on ChatMessageList
status: todo
priority: low
labels:
  - hardening
  - perf
workstream: WS48
workstreamId: WS48-7
blocked: true
order: 2
created: '2026-12-01T21:41:15.262Z'
updated: '2026-12-06T18:32:41.760Z'
---
Follow-up from WS48-6, which left this item out of its DOM-hotspot scope.

## Problem
`AgentMessage.vue` wraps every agent message in its own `<UContextMenu>`. That creates a ContextMenuRoot, a Trigger and `UContextMenuContent` per message in a long thread. The items are already built only when the menu opens (`onMenuOpen`), so what's left is the cost of the component instances themselves.

The menu can't be added on first hover, as `LazyTooltip` does for tooltips. Swapping in the wrapper would rebuild the message body, which resets any steps the user has expanded and replays the entrance animation.

## Scope
- Put one `UContextMenu` around the thread in `ChatMessageList.vue`. When it opens, build the items from the closest agent message to the event target (for example a `data-agent-msg-id`): **Copy** when there's a selection inside that message, otherwise **Copy message**.
- Remove the per-message `UContextMenu` from `AgentMessage.vue`.
- Menus nested inside a message still win: Reka's `ContextMenuTrigger` doesn't open when an inner trigger has already handled the event (`event.defaultPrevented`).
- Right-clicking anywhere in the thread that isn't an agent message (user messages, gaps, separators) must still get the global edit menu. Reka opens a trigger regardless of where in it you click, so this needs a capture-phase check or a trigger limited to agent messages. Work this out before building.

## Done when
- Right-click Copy / Copy message works as before, including on a selection inside a message.
- A long thread mounts no per-message ContextMenu components.
- Lint, typecheck and tests pass.
