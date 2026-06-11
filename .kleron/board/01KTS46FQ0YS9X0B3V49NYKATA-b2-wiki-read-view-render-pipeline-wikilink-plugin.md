---
taskId: 01KTS46FQ0YS9X0B3V49NYKATA
title: 'B2 — Wiki read view: render pipeline + wikilink plugin + TOC + backlinks'
status: todo
priority: medium
labels:
  - phase-b
  - renderer
  - ui
  - openai
order: 5
created: '2026-06-10T19:17:26.863Z'
updated: '2026-06-11T20:41:49.463Z'
agent: openai/gpt-5.4
effort: high
branch: 0.9/b-wiki-panel
dependsOn:
  - A2
  - B1
blocks: []
---
**Agent:** OpenAI `gpt-5.4` (effort: high) — markdown-it plugin + render-view components against B1's contract.

**Goal:** The polished read experience: markdown render with interactive wikilinks, a scroll-spy TOC, and a backlinks footer.

### Scope (new files, mounted into B1's WikiPanel)
- `src/renderer/src/utils/markdownWikilink.ts` (clone `src/renderer/src/utils/markdownFileRef.ts`).
- `src/renderer/src/components/panels/wiki/WikiReadView.vue`, `WikiToc.vue`, `WikiBacklinks.vue`.

> Depends on **B1** (panel shell + store contract) and **A2** (`wikiGetIndex`, `wikiGetBacklinks`, `wiki:changed`). Use the single-source wikilink regex from `src/shared/wiki.ts` (A1) — do not re-derive it.

### Spec
- **`WikiReadView.vue`:** `renderMarkdown` (markdown-it/Shiki) + the wikilink plugin; wiki typography CSS — styled headings and callouts via a markdown-it container rule.
- **`markdownWikilink.ts`:** resolved links → interactive spans (click = navigate same tab + push history; ctrl/cmd-click = new tab). Broken links styled distinctly with click-to-create (`wikiCreate` then navigate). Resolution reads a **renderer-side index mirror** (`wikiGetIndex`, refreshed on `wiki:changed` + `kanban:changed`) so rendering stays synchronous; the first render before the mirror arrives uses a neutral "unknown" style and re-renders on arrival.
- **`WikiToc.vue`:** right rail, `IntersectionObserver` scroll-spy across h1–h3. Rebind after Shiki theme re-render.
- **`WikiBacklinks.vue`:** footer; `wikiGetBacklinks`; clicking a backlink pushes history.

### Verify
- `npm run lint && npm run typecheck`
- Unit: wikilink plugin parse/render (alias, heading, broken).
- Manual: open a doc → TOC scroll-spy tracks position + backlinks list; click a wikilink → target opens, back returns; broken link click → creates the doc and navigates.

### Lifecycle / sign-off
Branch `0.9/b-wiki-panel`. Push → **in-review**. Context: `docs/pkm/design.md` Phase B tree + "Wikilink plugin". Related: [[b1-wiki-panel-store-routing-and-shell]], [[a1-wiki-types-and-wikiservice]], [[orchestration]].
