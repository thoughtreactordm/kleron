---
taskId: 01M35RC1HHSS5PXXY2GX5C4GYH
title: >-
  cascade: derive the advertised Kleron tool list from the registry instead of
  hardcoded prose
status: backlog
priority: high
labels:
  - antigravity
  - cascade
  - agents
  - dry
workstream: WS21
workstreamId: WS21-13
effort: medium
order: 93
created: '2026-09-22T23:49:13.383Z'
updated: '2026-09-23T15:10:17.664Z'
---
**Every non-Claude agent can only use the handful of tools someone remembered to name in a string.**

`src/main/adapters/antigravity/cascadeSystemPrompt.ts:90` advertises the Kleron tool surface as hand-written prose:

```ts
'Available MCP tools include `kleron_ask_user`, `kleron_delegate`, `kleron_wiki_*`, and ' +
  '`kleron_kanban_*`.\n' +
  `The MCP tool group named "${opts.mcpServerName}" is Kleron's own bridge - ...`
```

Four families, against 58 tools the bridge actually delivers.

## Confirmed by falsification test — names are the only missing piece

A live test settled the scope of this card. Asked to use `kleron_chat_search` **with the tool named explicitly**, Gemini:

1. read `~/.gemini/antigravity/mcp/kleron-0eae7427/kleron_chat_search.json`
2. called `call_mcp_tool` → `kleron_chat_search`
3. returned the right conversations in **one** call

The same request without the name produced 34 `run_command`/`view_file`/`grep_search` calls, no `call_mcp_tool` at all, and no answer.

So the bridge is fully operational and the gate works. The defect is purely advertisement.

## Scope reduction: advertise names, NOT descriptions

Antigravity materializes **every gated tool's JSON schema to disk**, one file per tool, under `~/.gemini/antigravity/mcp/<serverName>/`. Verified:

- `kleron-0eae7427` → 58 files, including `kleron_chat_search.json`
- older session dirs → 57 files each (pre-#89). The +1 is exactly `chat_search`.

Gate accounting is exact: 65 registry − 7 withheld = 58 exposed. The 7 withheld are precisely the settings-gated ones — `kleron_preview_click/evaluate/type`, `kleron_workstream_list/create/update`, `kleron_propose_plan`.

The model therefore already has every description available and **reads them on demand** — it did exactly that, unprompted, before calling. So the prompt only needs the **names**. Embedding 58 descriptions would cost significant tokens every turn to duplicate what is already on disk.

Do **not** hardcode the `~/.gemini/...` path in the prompt — that is Antigravity's internal layout, not Kleron's, and would be fragile. Just list names.

## The paradigm already exists — reuse it

Two of three consumers already derive from `KLERON_TOOLS` + the session gate:

- `KleronMcpService.buildServerFor():386` — iterate registry, filter `tool.gate(gateInput)`, register.
- `buildToolCatalog():47` in `tools/catalog.ts` — iterate registry, filter gate + curated menu, render zod via `z.toJSONSchema`.

Only `cascadeSystemPrompt.ts` restates the catalog by hand.

## Work

- Extract a shared helper beside the registry, e.g. `gatedKleronToolNames(gate, { curatedOnly? })`.
- Have all three consumers use it, so `KleronMcpService` and `catalog.ts` lose their duplicated filter loops.
- Build the cascade prompt's list from it — **names only**.
- `cascadeSystemPrompt` already gates tool mentions on `opts.mcpServerName` being present (comment at line 66). Preserve that: no server name means no bridge, so mentioning tools would reference things that do not exist for the turn.

## Test

- Prompt output for a given gate contains every tool that gate admits, and none it excludes.
- Toggling a gated feature (e.g. `workstreams.enabled`) changes the advertised list.
- No `mcpServerName` → no tool section at all.

## Related

`kleron_chat_search` was also missing from the http-agentic curated menu; that half is fixed in #94 along with a drift guard. The guard does not cover this Cascade path.
