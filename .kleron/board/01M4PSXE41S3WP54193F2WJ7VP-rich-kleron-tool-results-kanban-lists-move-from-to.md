---
taskId: 01M4PSXE41S3WP54193F2WJ7VP
title: 'Rich Kleron tool results: kanban lists + move From → To chip'
status: in-review
priority: medium
labels:
  - chat
  - kleron-mcp
workstream: WS10
workstreamId: WS10-11
dependsOn:
  - 01M4PSX7GR06VE50PXZHWSG2KP
order: 2
created: '2026-10-12T00:58:59.067Z'
updated: '2026-10-12T01:29:49.859Z'
---
Phase 2 of [[spec-rich-kleron-tool-results]]. Plugs into the widget mechanism from the seam card. Work on `tweaks/chat-and-command-bar-polish`.

## Scope

1. **Move chip.** `move_card` shows a From → To column chip built from `previousStatus` (added in the prep card) and `status`, with column titles taken from `kanban.columns`. The chip records the move as it happened; the card under it stays live.
2. **List widget** for `list_cards` / `get_board`: a compact list grouped by column. Rows show the title, priority, and workstream colour, and open the card on click.
3. **Capped preview (locked decision).** The list is always visible, shows the first ~5 rows, and has an "N more" control that expands in place.
4. **Clipped results.** Results are capped at `TOOL_RESULT_MAX_CHARS = 8000` (`src/shared/streamEvents.ts`), so a large list won't parse as JSON. The resolver regex-extracts `"taskId":"…"` from the clipped text and hydrates rows from the store, marking the list "clipped".

## Done when

- A long `list_cards` result renders grouped rows even when clipped.
- `move_card` shows the From → To chip on fresh and persisted chats.
- Lint, typecheck and tests pass (resolver tests cover the clipped path). The user verifies in their dev instance.
