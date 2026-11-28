---
taskId: 01M7WMVQRDJB0Z6GFB3WGJY8XM
title: 'Wiki WYSIWYG editor: port Prose''s TipTap editor with wikilink support'
status: backlog
priority: medium
labels:
  - p2
workstream: WS36
workstreamId: WS36-13
dependsOn:
  - 01M7WMTRB0TD7EPJHHVRKKCH9H
  - 01M7WMVA9VYBYZPV43Q8Z45CW5
effort: xhigh
order: 13
created: '2026-11-20T14:13:12.587Z'
updated: '2026-11-20T14:13:12.587Z'
---
Spec: [[spec-wiki-absorbs-prose]] (D2, P2.13). This is a large merge and refactor, so it has its own card.

- Bring the Prose TipTap (`UEditor`) surface into the Wiki edit view: toolbar, block handle, callout, math, table menu, link popover, and the rich block views. Keep the CodeMirror source-mode toggle.
- Add a **wikilink node or mark**:
  - round-trips `[[target]]`, `[[target|alias]]` and `[[target#heading]]` byte-for-byte
  - renders resolved and broken states through the shared resolver (title tier from WS36-4)
  - a `[[` completion that matches titles and inserts `[[name|Title]]`
  - click to navigate, and a confirm before creating a doc from a broken link
- Extend the fidelity guard (`proseFidelity`) so wikilinks no longer force source mode. Add round-trip tests over the real vault docs.
- Autosave, disk alerts, images and AI from WS36-9..11 must work in both editors.
- A setting picks the default mode (visual or source).

**Depends on:** WS36-4, WS36-9.
