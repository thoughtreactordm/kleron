---
taskId: 01M3VYT91VVM4GV457D2XAZ488
title: Shared tab bar + TOC (generalize Wiki components)
status: in-review
priority: medium
labels:
  - renderer
  - prose
  - wiki
  - dry
workstream: WS27
workstreamId: WS27-3
dependsOn:
  - 01M3VYSSD2F8TN8CTDABGCVAJQ
effort: medium
order: 0
created: '2026-10-01T14:45:08.792Z'
updated: '2026-10-01T16:59:44.958Z'
---
**Agent:** _tbd_ (effort: medium) · Extract `WikiTabBar` and `WikiToc` into shared components used by both Wiki and Prose. Spec: [[spec-prose-panel]] (D7).

**Goal:** One tab bar and one TOC rail implementation. The Wiki panel migrates to the shared versions with no visible change, and Prose adopts them.

### Scope
- `components/panels/wiki/WikiTabBar.vue` → `components/panels/_shared/DocTabBar.vue` (or similar): a generic tab model `{ id, title, dirty?, icon?, loose? }` with `select` / `close` / `new` events. Wiki-specific concerns (vault names, `new-doc` flow) stay in `WikiPanel.vue`.
- `components/panels/wiki/WikiToc.vue` → shared `DocToc.vue`: takes a container element. Make heading levels and the observer root margin props. It must work against the TipTap `ProseMirror` DOM as well as `MarkdownViewer` output (TipTap headings have no ids, so keep the slug-assign fallback without mutating the ProseMirror doc; use a decoration or a data attribute instead).
- Replace Prose's `UTabs` strip with the shared tab bar; mount the shared TOC in the right rail with scroll-spy against the editor scroll container.
- Delete the old wiki copies once the Wiki uses the shared ones.

### Acceptance
- Wiki tabs and TOC look and behave the same as before.
- Prose shows a live TOC that tracks the scroll position and jumps on click.
