---
taskId: 01M3VYTZMT6SDF0PAG900E4ZAB
title: Prose navigator file operations + manual order
status: in-progress
priority: medium
labels:
  - renderer
  - main
  - prose
workstream: WS27
workstreamId: WS27-6
dependsOn:
  - 01M3VYTQZVQD95J9J2B5E3S5Q0
effort: high
order: 3
created: '2026-10-01T14:45:31.926Z'
updated: '2026-10-01T17:51:38.875Z'
---
**Agent:** _tbd_ (effort: high) · Create, rename, move, reorder and delete docs and folders from the navigator. Spec: [[spec-prose-panel]] (D8, D12).

**Goal:** A writer never needs the Explorer to organize a prose project.

### Scope
- Context menu and toolbar: New doc, New folder, Rename (inline), Duplicate, Delete (**OS trash** via `shell.trashItem`, with a confirm), Reveal in Explorer.
- New doc: filename from a typed title (slugified), optional `# Title` seed; opens immediately with the title focused.
- Drag and drop in `UTree`: reorder within a folder (writes the order map in `prose.json`) and move across folders or pins (real `rename` on disk, then update both order maps).
- On move or rename, rewrite **the moved doc's own** relative links (images, `./other.md`). Inbound links from other docs are out of scope (backlog wikilinks card).
- Open tabs follow their file through a rename or move (update `filepath`, keep the editor state).
- Every failure (name collision, permission) goes through `notifyError` with a remedy.
- Palette: "Prose: New Doc", "Prose: New Folder".

### Acceptance
- Dragging a doc above a sibling persists the order across restarts and in git.
- Moving a doc with `![](./img.png)` keeps the image rendering.
