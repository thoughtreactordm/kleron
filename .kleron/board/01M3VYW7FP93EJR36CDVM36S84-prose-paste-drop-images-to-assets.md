---
taskId: 01M3VYW7FP93EJR36CDVM36S84
title: Prose paste/drop images to assets/
status: in-review
priority: medium
labels:
  - renderer
  - main
  - prose
  - images
workstream: WS27
workstreamId: WS27-13
dependsOn:
  - 01M3VYTGXBBEF3QAXKNBVPSPND
effort: medium
order: 1
created: '2026-10-01T14:46:12.723Z'
updated: '2026-10-01T20:28:17.326Z'
---
**Agent:** _tbd_ (effort: medium) · Images in writing projects without manual file wrangling. Spec: [[spec-prose-panel]] (D16).

**Goal:** Pasting or dropping an image into a doc writes it to a sibling `assets/` folder and inserts a relative `![](assets/…)` link.

### Scope
- Paste (clipboard image data) and drop (OS files, browser images). Look at how the chat attachments store handles clipboard and drag images, and reuse what fits.
- Filename: `<doc-slug>-<short-hash>.<ext>`; never overwrite. `assets/` is created on demand next to the doc.
- Loose or untitled docs: block the image insert with a toast prompting "Save to…" first (an image path needs a home).
- Images render in the editor from local relative paths (resolve against the doc's folder; check the renderer's CSP/protocol for local file images).
- Hide `assets/` folders in the navigator tree by default.

### Acceptance
- A pasted screenshot appears inline, exists on disk in `assets/`, and the markdown link is relative.
