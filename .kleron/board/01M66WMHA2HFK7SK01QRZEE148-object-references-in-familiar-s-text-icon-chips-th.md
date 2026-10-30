---
taskId: 01M66WMHA2HFK7SK01QRZEE148
title: >-
  Object references in Familiar's text: icon chips that open files, tools, wiki
  docs, cards, artifacts and delegate jobs
status: todo
priority: medium
labels:
  - familiar
  - ui
  - p2.8
workstream: WS31
workstreamId: WS31-68
dependsOn:
  - 01M66WHQ3DV7S84B04WV4CQ3K3
effort: high
order: 32
created: '2026-10-30T17:10:05.887Z'
updated: '2026-10-30T17:10:05.887Z'
---
Spec: [[spec-familiar-sidekick]] §4.7 (rendering). Decided at the 2026-10-30 review: auto-detect common forms, plus an explicit link syntax for anything ambiguous.

## Why
When Familiar mentions a file, tool, wiki doc, card, artifact or delegate job, you should see an icon and be able to open it. Today:
- Feed text renders through `renderMarkdownPlain` (`src/renderer/src/utils/markdown.ts`), whose `mdDocs` includes `fileRefPlugin`, so `.chat-file-ref` spans are emitted. But nothing in Familiar handles clicks (chat wires `onMarkdownClick` from `useFileRefPreview` in `ChatMessageItem.vue`), and the pill styling is scoped to `.chat-markdown .chat-file-ref` (`chat-markdown.css`), so they're inert and often unstyled.
- `[[wiki]]` links aren't parsed (`wikilinkPlugin` from `markdownWikilink.ts` isn't in `mdDocs`).
- Card ids, artifact ids, delegate jobs and tool names are plain text.
- The run detail's summary (`FamiliarRuns.vue`, the `selected.summary` paragraph) is raw `{{ }}` interpolation, so its markdown shows as source.

## Change
- **One Familiar markdown renderer** (in `src/renderer/src/components/panels/familiar/`, or a variant beside `renderMarkdownPlain` if chat can share it) used by the feed, request threads, run cards, the run summary, and the Brief tab.
- **Auto-detected forms:**
  - workspace-relative file paths (existing `fileRefPlugin`)
  - `[[doc-name]]` wiki links (reuse `wikilinkPlugin`)
  - board static ids like `WS31-12`, matched only against the board's real workstream tags (so `UTF-8` never matches)
  - artifact ids, matched against known artifacts
  - delegate job ids (`dlg-…`)
  - tool names: `kleron_*`, `mcp__<server>__<tool>`, and the agent's built-in tools in backticks (Read, Edit, Bash…)
- **Explicit syntax** for anything else or ambiguous: markdown links to `kleron://file/<path>`, `kleron://doc/<name>`, `kleron://card/<id>`, `kleron://artifact/<id>`, `kleron://delegate/<jobId>`, `kleron://run/<id>`, `kleron://request/<id>`. These render as chips and never navigate the window.
- **Chips:** an inline `UBadge`-style chip (or the `FamiliarAttachments.vue` chip pattern and its `ICONS`) with an icon per kind and the label. Clicks: file → editor (`useEditorPanel().openFile`, with the file-ref preview on hover like chat), doc → wiki panel, card → the card (reuse `KanbanCardPopover` / open-card), artifact → artifact panel, delegate → its job view, run/request → the feed or Runs tab. Tools get an icon and a tooltip only. Every chip is a `CONTEXT_CARD_MIME` drag source where a context card type exists.
- **Prompts.** Familiar's run, supervisor and coordinator prompts (`prompt.ts`, `supervisor.ts`) tell the agent to reference things by these forms and use `kleron://` links when unsure.
- **Run summary** renders through the same renderer.
- Nuxt UI primitives and semantic utilities; no scoped CSS.

## Acceptance
- A request answer that names a file, a `[[spec]]`, `WS31-12`, an artifact, a delegate job and `kleron_kanban_get_card` shows six chips, each with an icon, and each opens its target.
- The run detail summary renders markdown.
- Plain text like `UTF-8` or `COVID-19` stays text.
- Lint, typecheck and tests (detector unit tests) pass.
