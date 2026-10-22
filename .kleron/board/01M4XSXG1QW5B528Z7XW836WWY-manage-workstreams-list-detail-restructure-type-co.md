---
taskId: 01M4XSXG1QW5B528Z7XW836WWY
title: 'Manage Workstreams: list → detail restructure, type config → Settings'
status: in-progress
priority: high
labels:
  - kanban
  - ux
  - 0.26.x
workstream: WS30
workstreamId: WS30-6
effort: high
order: 129
created: '2026-10-14T18:13:42.069Z'
updated: '2026-10-22T15:58:59.344Z'
---
**Goal:** Make the Manage Workstreams slideout usable and consistent, and ready to host ticket binding in 0.27.0. Spec: [[spec-kanban-upgrades]] §7 A7 (decision P3).

### Scope
**Structure**
- **List view:** search, an Active / Archived segmented control (only Active has content until Part B adds archiving), and rows with color dot, tag, name and card count. Leave space for a bound-ticket badge (Part B). **New** in the header.
- **Detail view** (select a row): mirrors the card read view. Read mode shows name, tag, description (rendered), color, dependsOn and card counts by status, plus **Edit**. Edit mode holds the form. Back returns to the list.
- **Type config** (typeName, typeInitial / prefix, numbering model, require assignment, project override) **moves to Settings → Kanban**, wired per the settings rule.

**Audit fixes** (`KanbanWorkstreamPanel.vue`, as of 2026-10-14)
- Raw `<button>` color swatches (`213-248`) → a Nuxt UI control; tooltips show color names, not raw tokens.
- `USelect` → `USelectMenu` for numbering, depends-on and reassign (`50`, `257`, `308`), matching the card editor.
- Icon buttons get `aria-label`s (`125-160`); the action cluster can't crush the name (`108-109`, `124`).
- Project-override switch: confirm before clearing (`workstreamSetProjectConfig(null)`, `406-411`), and it joins the Save flow instead of writing immediately (this moves to Settings anyway).
- Numbering labels follow the actual prefix, not a fixed "WA/W1" (`354-357`); fix the naive `typeName + "s"` plural (`364`).
- Show the depends-on field with an empty hint when there are no other streams (`253`).
- Section labels use `type-section-label`. Replace the hand-built `<ul>` with the house list pattern.
- Keep the existing empty state and the delete `UModal` (reassign flow).

### Verify
- Create, edit, reorder and delete with reassign all work from the new list/detail flow.
- Type config is editable in Settings → Kanban; the project override still respects `allowProjectOverride`.
- Keyboard: tab through the list and actions; screen reader labels present.
- `npm run lint && npm run typecheck`

### Lifecycle
0.26.x patch. Part B card "Link UX" builds on this. Push → in-review.
