---
taskId: 01M4PSXXZ8ZNDTRF2JQY44STXQ
title: 'Rich Kleron tool results: preview console/network, chat_search, misc summaries'
status: in-review
priority: low
labels:
  - chat
  - kleron-mcp
workstream: WS10
workstreamId: WS10-14
dependsOn:
  - 01M4PSX7GR06VE50PXZHWSG2KP
order: 1
created: '2026-10-12T00:59:15.299Z'
updated: '2026-10-12T01:53:12.280Z'
---
Phase 5 of [[spec-rich-kleron-tool-results]]. Plugs into the widget mechanism from the seam card. Work on `tweaks/chat-and-command-bar-polish`.

## Scope

1. **Preview console/network**: level-coloured tables built on Nuxt UI (`UTable` or a compact list), with errors and warnings tinted by level. Use the capped preview.
2. **`chat_search`**: results are `[{conversationId, messageId, snippet, role, timestamp}]`. Show hit rows that open the conversation and scroll to the message, reusing the existing chat-search navigation path.
3. **Compact summaries** for `workspace_info` (folders, PM root, active repo + branch, dirty), `report_progress` and `change_settings` (the key → value changes applied).
4. Screenshot results are out of scope unless they already come through as images.

## Done when

- Each tool listed above renders a widget instead of the JSON tree, and the Raw toggle still works.
- Lint, typecheck and tests pass. The user verifies in their dev instance.
