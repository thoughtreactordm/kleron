---
taskId: 01M66WNHNTXQ6Z827EJAC1BPPE
title: >-
  Feed card Details typography: one label style, one value size, readable
  colours
status: todo
priority: medium
labels:
  - familiar
  - ui
  - p2.8
workstream: WS31
workstreamId: WS31-71
dependsOn:
  - 01M66WHQ3DV7S84B04WV4CQ3K3
  - 01M66WMHA2HFK7SK01QRZEE148
effort: medium
order: 35
created: '2026-10-30T17:10:39.030Z'
updated: '2026-10-30T17:10:39.030Z'
---
Owner bug report from the 2026-10-30 review: the Details section of feed cards has discordant sizes and label colours and is hard to read.

## What's there
- Container: `FamiliarMessage.vue` (the Details disclosure): `max-w-xl space-y-2 rounded-lg bg-elevated/50 px-3 py-2.5 text-sm`; toggle is an xs `UButton` with `text-dimmed hover:text-default`.
- Contents: `FamiliarFeedCard.vue` Details slot mixes:
  - author line `type-supporting text-dimmed`; headline `type-item-title text-highlighted`; body `chat-markdown text-sm`;
  - "Next:" `type-supporting text-muted`, its label `text-dimmed`; facts `type-supporting text-muted` (+ `font-mono` for the branch);
  - "Full output" as a link `UButton`, then a `font-mono text-xs` `<pre>` on `bg-default`;
  - history rows `type-supporting text-muted`, times `text-dimmed tabular-nums`, history body `chat-markdown` at the inherited size.
- `FamiliarRequestCard.vue`'s Details is a plain button rather than a disclosure, and its runs list uses `type-supporting text-muted`.

## Change
- One typographic system for every Details body (run, action, request, chain, digest cards):
  - **Labels**: one style (e.g. `type-section-label text-muted`), never `text-dimmed` for text you must read.
  - **Values and prose**: one size (`text-sm text-default`); markdown bodies at the same size.
  - **Mono** only for branches, paths, hashes and output, at the same size as the surrounding values or one step down, never two.
  - **Meta** (times, counts): `type-supporting text-muted tabular-nums`.
- Facts as a labelled two-column list (label / value) rather than run-on lines.
- Request cards use the same disclosure component as the others.
- Use the type-* classes in `assets/main.css` and Nuxt UI primitives (`UCollapsible`, `USeparator`); no scoped CSS, no left accent borders.

## Acceptance
- Run, action, request and chain Details all read in the same rhythm, in light and dark mode.
- No text you need to read is `text-dimmed`.
- Lint (including `audit:colours`) and typecheck pass. The owner checks it in their dev instance.
