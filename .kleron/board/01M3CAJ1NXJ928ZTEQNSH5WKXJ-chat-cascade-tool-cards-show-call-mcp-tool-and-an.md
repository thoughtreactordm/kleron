---
taskId: 01M3CAJ1NXJ928ZTEQNSH5WKXJ
title: >-
  chat: Cascade tool cards show "call_mcp_tool" and an empty {} result instead
  of what actually ran
status: backlog
priority: medium
labels:
  - chat-ui
  - antigravity
  - cascade
workstream: WS21
workstreamId: WS21-21
order: 97
created: '2026-09-25T13:02:31.090Z'
updated: '2026-09-25T13:02:31.090Z'
---
**Gemini tool cards tell the user nothing: the header reads `call_mcp_tool` and the result box shows `{}`, even when the call succeeded and returned data.**

Seen 2026-09-25 (conversation `4cccc579`, cascade `4b2ee1da`), on the first WS21-15 warm-up retest:
- The model called `kleron_kanban_list_cards` through `call_mcp_tool`. The card header said only `call_mcp_tool`, and its result was `{}`.
- The call had succeeded. Antigravity wrote the output to `~/.gemini/antigravity/brain/<cascadeId>/.system_generated/steps/13/output.txt`, which holds the full card list. The model then spent a `view_file` call reading that file back to see its own result.
- `grep_search` in the same turn also rendered `{}`, probably for the same reason.

## Cause

- **Result:** `mapCascadeStepToEvents` builds `tool_result` from `extractResultPayload(step)` (`AntigravityCascadeProtocol.ts:702`), which reads only the step payload. When Antigravity spills a large or MCP output to disk, the step carries no output and Kleron renders the empty object.
- **Label:** the tool card uses the raw Cascade tool name. For `call_mcp_tool`, the real tool is in the arguments (`ServerName`, `ToolName`, `Arguments`), and Kleron never shows it.

## Work

1. **Label:** render `call_mcp_tool` as the tool it invoked, for example "kleron_kanban_list_cards" with a small "via MCP" hint. Summarise the key arguments the same way other tool cards do. When `ServerName` is this session's Kleron server, treat it exactly like a native Kleron tool call.
2. **Result, Kleron's own tools:** Kleron served the call itself, so it already has the result. Correlate the MCP request served for this session token with the step (tool name + arguments + timing), and show that output. This doesn't depend on Antigravity's internal file layout.
3. **Result, everything else:** first dump a raw spilled step to check whether it names its output location, since the payload may point at the file. If it does, read the output from there, capped at the existing preview size. If it doesn't, show an honest placeholder such as "Output not included in the step (N bytes written by Antigravity)" rather than `{}`. **Do not hardcode the `~/.gemini/...` path;** it's Antigravity's layout, not ours.
4. Never render a bare `{}` or `[]` as a result. Treat an empty payload as "no output returned".

## Test

- **Unit:** a `call_mcp_tool` step with `ToolName: "kleron_kanban_list_cards"` produces a card labelled with that tool name. An empty-payload `DONE` step produces the placeholder, not `{}`. A Kleron MCP call's result is filled in from the served response.
- **Live:** rerun the WS21-15 prompt ("Call kleron_kanban_list_cards through call_mcp_tool with workspace WS21…"). Pass if the card shows the tool name and the returned cards, and ideally the model no longer needs a follow-up `view_file` on `output.txt`.

## Note

Whether the model's follow-up `view_file` goes away depends on what Antigravity feeds back to the model, which Kleron can't change. This card fixes what the user sees; the live test records whether it also helps the model.
