---
taskId: 01M3VYTGXBBEF3QAXKNBVPSPND
title: Prose fidelity guard + source mode
status: in-review
priority: high
labels:
  - renderer
  - prose
  - tiptap
  - codemirror
workstream: WS27
workstreamId: WS27-4
dependsOn:
  - 01M3VYSSD2F8TN8CTDABGCVAJQ
effort: high
order: 1
created: '2026-10-01T14:45:16.840Z'
updated: '2026-10-01T17:16:35.724Z'
---
**Agent:** _tbd_ (effort: high) · Make the TipTap surface safe for git-tracked markdown and add a CodeMirror source toggle. Spec: [[spec-prose-panel]] (D3, D4, Fidelity guard).

**Goal:** Opening a file never rewrites it. Files TipTap would mangle open in source mode with an explanation. Prose-authored files use a stable house style.

### Scope
- Round-trip check on open: raw → TipTap parse → serialize → normalize (line endings, trailing whitespace, equivalent bullet/emphasis markers) → compare. Classify the result as identical, style-only, or content loss.
- Content loss → open in source mode with a `UAlert` banner naming the lost constructs (HTML blocks, footnotes, table alignment, reference links, …). A "Edit in WYSIWYG anyway" action accepts the loss.
- A `pristine` flag per tab: no write until a real user edit. Untouched style-only files stay byte-identical on disk.
- Source mode: a WYSIWYG | Source toggle in the Prose toolbar that swaps in `shared/markdown/MarkdownEditor.vue` for the same doc. Content syncs both ways on toggle (re-run the guard when returning to WYSIWYG).
- Pin the serializer house style (`-` bullets, `*` emphasis, ATX headings, fenced code) in the TipTap markdown config and document it in the spec.
- Frontmatter must survive the guard untouched. Strip it before the parse and re-attach it on serialize until the properties block card lands.
- Tests: fixture corpus (headings, nested lists, task lists, code fences, tables, HTML, footnotes, frontmatter) asserting the classification.
- Palette entry "Prose: Toggle Source Mode" plus a shortcut.

### Acceptance
- Opening and closing any repo `.md` in Prose without editing leaves `git status` clean.
- A file with an HTML block opens in source mode with a banner.
