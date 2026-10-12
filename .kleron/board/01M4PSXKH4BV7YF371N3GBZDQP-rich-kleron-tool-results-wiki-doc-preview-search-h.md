---
taskId: 01M4PSXKH4BV7YF371N3GBZDQP
title: 'Rich Kleron tool results: wiki doc preview + search hits'
status: in-review
priority: medium
labels:
  - chat
  - kleron-mcp
workstream: WS10
workstreamId: WS10-12
dependsOn:
  - 01M4PSX7GR06VE50PXZHWSG2KP
order: 1
created: '2026-10-12T00:59:04.606Z'
updated: '2026-10-12T01:35:00.811Z'
---
Phase 3 of [[spec-rich-kleron-tool-results]]. Plugs into the widget mechanism from the seam card. Work on `tweaks/chat-and-command-bar-polish`.

## Scope

1. **Doc preview** for `wiki_read` / `wiki_create` / `wiki_update`: title, tags, a rendered markdown excerpt (reuse the chat markdown renderer, not a new one), and an Open button. Resolve through `useWikiIndex().entryFor()`, which initialises itself, and open via `useWikiPanel().openWiki(pathForEntry(entry))`, the same path `ChatToolCard.openDoc` uses today. `wiki_read` returns `{name, title, body, …}`. Create and update return only `name/title`, so read their excerpt from the index or disk.
2. **Search hits** for `wiki_search`: results are `[{score, path, type: 'document'|'card', snippet, title}]`. Show clickable rows with the snippet. Card hits open the card and doc hits open the doc. Use the capped preview (~5 rows + "N more").
3. Remove the header's "Open doc" button where the widget already offers Open, so the action isn't duplicated.

## Done when

- Wiki tool calls show the doc or the hits inline, and every row opens the right target.
- Lint, typecheck and tests pass. The user verifies in their dev instance.
