---
taskId: 01M38PCVRTA0HZKVY9AAFH98X7
title: Replace gray-matter with js-yaml v4 plus a small frontmatter splitter
status: in-review
priority: medium
labels:
  - dependencies
  - supply-chain
  - pkm
workstream: WS16
workstreamId: WS16-21
effort: medium
order: 1
created: '2026-09-24T03:12:26.386Z'
updated: '2026-11-03T21:29:17.720Z'
---
**Goal:** `gray-matter` brings `js-yaml` v3, which drags in `esprima` (an entire JavaScript parser) plus `argparse`, `sprintf-js`, `kind-of`, `extend-shallow`, `is-extendable`. `js-yaml` v4 dropped `esprima` and `argparse`. Kleron only uses two calls, so the swap is a thin wrapper, not a refactor.

### Usage today (verified 2026-09-23)
- `matter(raw)` → `{ data, content }`: `src/main/services/KanbanService.ts:435`, `src/main/services/WikiService.ts:464` and `:516`.
- `matter.stringify(body, frontmatter)`: `KanbanService.ts:527`, `WikiService.ts:571`, plus fixtures in `KanbanService.test.ts:338,359` and `WikiService.test.ts:150,334`.
- `src/renderer/src/utils/frontmatter.ts:37` has its own `parseFrontmatter` already, so the renderer does not depend on `gray-matter`.

### Scope
- Add `js-yaml` ^4 as a direct dependency (`@types/js-yaml` in devDependencies).
- Add `src/main/util/frontmatter.ts` with `parse(raw): { data, content }` and `stringify(content, data): string`. Split on a leading `---\n ... \n---\n` block only; no excerpt, no custom delimiters, no `matter.read`. About 15 lines.
- **Byte-for-byte compatibility matters here.** Card and wiki files are git-tracked and diffed by humans. `stringify` must emit the same YAML gray-matter did for the existing frontmatter shapes (quoted ISO timestamps like `created: '2026-09-23T16:50:39.092Z'`, list items as `  - label`, empty body handling). Write the test first: round-trip every file under `.kleron/board/` and `.kleron/wiki/` and assert the output is identical to the input.
- Replace the four call sites and the four test fixtures. Remove `gray-matter`.

### Verify
- Round-trip test above passes on the real board and wiki.
- Kanban and wiki panels still load, edit, and save a card and a doc.
- `npm run lint && npm run typecheck` + vitest green.

### Parallelization
Touches `KanbanService.ts` and `WikiService.ts`; serialize with any active PKM card that edits those files.

### Lifecycle / sign-off
Push → in-review. Human check: open a card and a wiki doc after the change and confirm `git status` shows no rewrite noise.
