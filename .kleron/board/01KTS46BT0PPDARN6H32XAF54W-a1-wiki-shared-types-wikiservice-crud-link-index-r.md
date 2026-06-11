---
taskId: 01KTS46BT0PPDARN6H32XAF54W
title: 'A1 — Wiki shared types + WikiService (CRUD, link index, resolution, search)'
status: in-review
priority: high
labels:
  - phase-a
  - backend
  - foundation
  - anthropic
order: 0
created: '2026-06-10T19:17:26.863Z'
updated: '2026-06-11T18:32:05.097Z'
agent: anthropic/claude-opus-4-8
effort: high
branch: 0.9/a-wiki-engine
dependsOn: []
blocks:
  - A2
  - A3
  - B1
  - B2
---
**Agent:** Anthropic `claude-opus-4-8` (effort: high) — resolution-precedence + link-index correctness with an exhaustive test suite; the Wiki keystone.

**Goal:** Build the Electron-free Wiki engine: vault CRUD, a forward/reverse link index across wiki docs AND board cards, deterministic link resolution, and scored search — all mirroring the `KanbanService` shape and test style.

### Scope (new files only)
- `src/shared/wiki.ts`
- `src/main/services/WikiService.ts`
- `src/main/services/WikiService.test.ts`

> Independent of Phase C/D — can start as soon as a `0.9/a-wiki-engine` branch is cut. Stays Electron-free like `KanbanService` (no `app`/`BrowserWindow` imports) so it is unit-testable.

### Spec
**`src/shared/wiki.ts`:** `WIKI_DIR` (`'.kleron/wiki'`), `WikiDoc`, `WikiLink`, index/resolve result types, `wiki:changed` channel constant, and a **single-source wikilink regex** matching `[[target|alias]]` and `[[target#heading|alias]]`. This regex is the one source of truth reused by the watcher, MCP, and the renderer plugin (B2).

**`src/main/services/WikiService.ts`:**
- CRUD under `.kleron/wiki/`: atomic writes (reuse the atomic-write pattern), **path-traversal guards confining every path to the vault**, slug-from-title filenames. Lazy-create the vault on first write (do not create on read).
- **Link index** over `wiki/**/*.md` + `board/*.md`: forward (outlinks) and reverse (backlinks) maps, incremental per-file updates.
- **Resolution precedence:** wiki filename → card filename → card title → ULID-prefix fallback (survives title renames) → broken. Deterministic collision handling (wiki > board, newest > oldest); surface ambiguity in the resolve result.
- Simple scored title+content search (no new dependency).

**`WikiService.test.ts`** mirroring `KanbanService.test.ts`: CRUD, link extraction (alias + heading forms), resolution precedence (each tier), backlinks, broken links, path-traversal rejection, incremental index update on a single-file change.

### Verify
- `npm run lint && npm run typecheck`
- `npm test -- WikiService` (full suite green)
- Manual: create a doc, link `[[Card Title]]`, confirm it resolves to the board card; rename the card title → ULID-prefix fallback still resolves.

### Lifecycle / sign-off
Branch `0.9/a-wiki-engine`. Push → **in-review**. Context: `docs/pkm/design.md` Phase A "Shared"/"Main". Related: [[a2-wikiwatcher-and-wiki-ipc]], [[a3-wiki-mcp-tools-and-kickoff-resolver]], [[orchestration]].
