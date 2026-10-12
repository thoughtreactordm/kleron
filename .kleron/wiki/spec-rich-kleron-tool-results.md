---
title: 'Spec: Rich Kleron MCP tool results in chat'
created: '2026-10-12T00:41:54.930Z'
updated: '2026-10-12T00:59:33.922Z'
---
# Spec: Rich Kleron MCP tool results in chat

> Status: **planned** (2026-10-11). Decisions confirmed, work cut into WS10 cards (see Plan). Built on `tweaks/chat-and-command-bar-polish`. Related backlog item: [[remaining-pkm-work-items]] ("Parse PKM Kleron MCP tool usage in chat into richer UI/UX").

## Problem

Kleron MCP tool calls (`kleron_kanban_*`, `kleron_wiki_*`, `kleron_workstream_*`, `kleron_ouro_*`, `kleron_preview_*`, `kleron_chat_search`, `kleron_workspace_info`) render as generic tool cards. After the polish pass their results show as a JSON tree, which is better than raw text but still doesn't show the actual Kleron objects (cards, docs, workstreams, runs).

## What already exists (from the polish pass)

- `src/renderer/src/utils/toolPartUi.ts`: `toolCategory()` / `toolHue()`. Kleron tools map to `plan`, `search` (`*_search`), `web` (preview, artifact) or `agent` (delegate). `kleronOp()` normalises namespaced (`mcp__kleron__kleron_x`) and bare (`kleron_x`) names, so every brand matches.
- `src/renderer/src/utils/toolFacts.ts`: header labels. JSON results surface `title`/`name`, a `status`/`model` the summary lacks, and array counts.
- `src/renderer/src/utils/toolResultBlocks.ts` + `components/chat/ToolResultBody.vue` + `ToolResultJsonTree.vue`: the generic result parser and renderer. JSON becomes a `UTree`; `<tag-name>` sections, `<persisted-output>`, `<system-reminder>` and cat-n Reads are all handled.
- The tool-result cap is now `TOOL_RESULT_MAX_CHARS = 8000` (`src/shared/streamEvents.ts`, `clipToolResult()`). Parts carry `truncated` and `exitCode`.
- Main-side summaries for Kleron tools are built in `StreamParserService.formatKleronTool()` from the **input** (e.g. `Move card → in-review`). Facts and widgets must come from the **result**.
- Fixed alongside: `kleron_kanban_list_cards` / `get_board` now omit card `body`/`extra` and add `hasBody` (`kanbanCardListing()` in `src/main/kleron-tools/kanban.ts`). An in-review list had hit 212K chars and Claude replaced it with an error.

## Design (confirmed 2026-10-11)

| Decision | Choice | Why |
|---|---|---|
| Data source | **Live** from stores (kanban/wiki/workstream) with the result payload as fallback | Forced: single-card results are slim summaries (`taskId, title, status, priority, labels, order`) and `KanbanCard.vue` needs the full card |
| Placement | Widget **inside** the tool card, under the coloured header, **visible even when collapsed**; raw result behind a "Raw" toggle; errors never get a widget | — |
| List widgets | **Capped preview**: always visible, first ~5 rows + "N more" expands in place | Keeps long rounds readable |
| Kanban interactivity | **Full menu**: render `KanbanCard.vue` (compact), which already embeds `KanbanCardPopover` | Per-card menus must reuse the popover |

## Code facts that shape the plan

- **Kanban store is empty until the Kanban panel mounts.** `KanbanPanel.vue` is the only caller of `kanban.initBoard()`, which also creates the board on disk. Chat needs an idempotent load-only `ensureLoaded()`.
- **`move_card` has no origin.** The result is the post-move summary; From → To needs an additive `previousStatus` field.
- **Clipped lists don't parse.** At 8000 chars a large `list_cards` is invalid JSON; the resolver regex-extracts `taskId`s and hydrates from the store.
- **`KanbanCard.vue` renders standalone.** DnD state is module-scoped (`useKanbanDnd`). Clicking selects on the board; dragging from chat into a board column works. The host must handle `edit` / `pin-to-chat` / `delete`.
- **Wiki is easy.** `useWikiIndex()` initialises itself; `entryFor()` + `pathForEntry()` + `useWikiPanel().openWiki()` already back the header's Open doc.

## Plan (WS10 cards)

0. **Prep fixes**: round cap shows most recent N and exempts Kleron tools; plain-text oversized-result error → `persisted` block; `move_card` `previousStatus`; kanban `ensureLoaded()`.
1. **Widget seam + single card**: pure resolver `utils/kleronToolWidget.ts` → `WidgetSpec | null`; `components/chat/kleron/KleronToolWidget.vue` dispatcher wired into `ChatToolCard`; compact live `KanbanCard`.
2. **Kanban lists + move chip**: From → To chip; `list_cards`/`get_board` grouped by column, clipped-tolerant.
3. **Wiki**: doc preview for read/create/update; `wiki_search` hits.
4. **Workstreams + Ouro**: coloured rows with live done/total; run status card via `useOuroRun`.
5. **Preview + misc**: console/network tables, `chat_search` hits, `workspace_info` / `report_progress` / `change_settings` summaries.

Phases 2–5 depend only on phase 1 and can land in any order.

## Gotchas found

- **Tool-call cap hides MCP calls.** `chat.tools.maxVisibleCalls` (default 4, `RoundCardList.vue`) shows the **first** N groups of a round. MCP calls late in a round were hidden behind "Show all", which looked like "MCP tools don't render". Fixed in phase 0.
- **Another oversized-result format.** Claude's oversized-result error comes as plain text, `Error: result (N characters …) exceeds maximum allowed tokens. Output has been saved to <path>`, with no `<persisted-output>` tag. Fixed in phase 0.
- **Edits skip the tool card.** File-edit tool-uses with full input become inline diff slices (`useMessageSegments`), never tool cards. Edit `+/-` facts only show for edits without diff input.
- **No preview for Kleron UI.** The preview tools can't render Kleron's own Electron UI; ask the user to verify in their dev instance.
