---
taskId: 01M3VYW23VWX4GK06E34MNC631
title: Prose block drag handles + turn-into
status: in-review
priority: medium
labels:
  - renderer
  - prose
  - tiptap
  - nuxt-ui
workstream: WS27
workstreamId: WS27-12
dependsOn:
  - 01M3VYTGXBBEF3QAXKNBVPSPND
effort: medium
order: 0
created: '2026-10-01T14:46:07.224Z'
updated: '2026-10-01T20:20:02.927Z'
---
**Agent:** _tbd_ (effort: medium) · Notion-like block manipulation. Spec: [[spec-prose-panel]] (D16).

**Goal:** Hovering a block shows a gutter handle to drag-reorder it and a menu to duplicate, delete or turn it into another block type.

### Scope
- Use `UEditorDragHandle` (look it up in the Nuxt UI MCP first) rather than a custom TipTap extension.
- Handle menu (`UDropdownMenu`): Turn into (paragraph, H1–H3, bullet, numbered, task list, quote, code block), Duplicate, Delete, Copy link to heading (headings only).
- Expand the formatting toolbar beyond today's bold/italic/code/H1/bullet: strike, link, H2/H3, numbered and task lists, quote, code block. Use `UEditorToolbar` items.
- Keyboard: Alt+↑/↓ moves the current block (check for shortcut collisions).
- Everything must serialize through the house style (no new syntax).

### Acceptance
- Dragging a list item or heading section reorders it, and the saved markdown reflects the new order with no other changes.
