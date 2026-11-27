---
taskId: 01M35QJFYGZ2ZRRG25THDCRRF8
title: 'cascade: strip &lt;WAITING_FOR_MESSAGES&gt; scaffolding from agent replies'
status: done
priority: medium
labels:
  - antigravity
  - cascade
  - bug
  - chat-ui
workstream: WS21
workstreamId: WS21-9
effort: low
order: 39
created: '2026-09-22T23:35:16.167Z'
updated: '2026-11-27T15:50:41.328Z'
---
When Gemini 3.8 Flash delegates to a subagent and finishes its tool calls, it emits internal scaffolding into `pr.response`:

```text
<WAITING_FOR_MESSAGES> Waiting for messages from:
* Subagent 93ab5c44-3e8d-4228-991f-68acea55c9e7 (Git Integrator) </WAITING_FOR_MESSAGES>
```

`AntigravityCascadeProtocol.ts` emits `pr.response` raw, so this pseudo-XML lands in the chat bubble as unformatted markdown.

**This was previously reported as already fixed — it is not.** Searching `src/` for `WAITING_FOR_MESSAGES` returns zero matches on current `main`. The sanitizer has never been written.

## Work

- Filter `pr.response` with `/<WAITING_FOR_MESSAGES>[\s\S]*?(?:<\/WAITING_FOR_MESSAGES>|$)/gi`. The `|$` branch matters — a truncated stream can leave the block unclosed.
- Emit `{ type: 'text', content: cleaned }` only when the cleaned text still has non-whitespace. If the response was pure scaffolding, emit no text event rather than an empty bubble.

Kleron already tracks running subagents through `subagents_spawned` and renders them in `ChatWaitingBar.vue` and `ChatSubagentDrawer.vue`, so nothing is lost by dropping the text — the information is already on screen, better formatted.

## Test

- A response containing a full scaffolding block plus real prose → prose survives, tags gone.
- A response that is *only* scaffolding → no `text` event emitted.
- An unterminated `<WAITING_FOR_MESSAGES>` block → still stripped.

## Resolution (2026-11-27)

Landed in `85b20b7d` (PR #104, 0.23.2). The scaffolding regex in `AntigravityCascadeProtocol.ts` handles a scaffolding-only reply, a block plus prose, and an unterminated block (all tested). Closed in the 2026-11-27 ticket hygiene pass.
