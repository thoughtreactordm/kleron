---
taskId: 01M3VYVWPDZQF7PPW8BPKFRYEG
title: Prose autosave + live reload + conflicts
status: in-review
priority: high
labels:
  - renderer
  - main
  - prose
  - fs-watch
workstream: WS27
workstreamId: WS27-11
dependsOn:
  - 01M3VYTGXBBEF3QAXKNBVPSPND
effort: high
order: 1
created: '2026-10-01T14:46:01.673Z'
updated: '2026-10-01T20:12:40.358Z'
---
**Agent:** _tbd_ (effort: high) · Notion-style saving that coexists with agents editing the same files. Spec: [[spec-prose-panel]] (D5, D15, Live reload and conflicts).

**Goal:** Writes happen automatically. External (agent) edits show up live. Neither side silently clobbers the other.

### Scope
- Settings `prose.autosave` (bool, default true) and `prose.autosaveDelayMs` (default ~1000), lite, wired into the settings tab.
- Autosave: debounce after idle, flush on blur, tab switch, panel close and app quit. Respect the `pristine` flag from the fidelity guard. Ctrl+S forces a flush. With autosave off, keep the dirty dot, the close guard and TopMenu Save / Save All.
- Track the last-written content hash per tab so our own writes don't trigger a reload.
- Watch open files (reuse existing fs-watch IPC). External change + clean tab → reload in place, keeping cursor and scroll where possible. External change + local unsaved edits → pause autosave and show a conflict `UAlert`: **Keep mine** / **Take theirs** / **Compare**. Compare opens the existing diff view (EditorPanel diff mode).
- Deleted-on-disk → the tab marks itself orphaned with a "Restore" (re-save) or "Close" choice.

### Acceptance
- An agent editing an open, clean doc updates the tab within about a second.
- Typing during an agent write raises the conflict prompt, never a silent overwrite.
