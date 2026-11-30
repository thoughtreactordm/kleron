---
taskId: 01M8Q53CQE36KESQF8BSK5XE02
title: InventoryList + StatusDot shared settings components
status: backlog
priority: high
labels:
  - settings
  - components
workstream: WS45
workstreamId: WS45-2
dependsOn:
  - 01M8Q5329SWZMX7RN0228NJ4A3
order: 61
created: '2026-11-30T21:17:15.885Z'
updated: '2026-11-30T21:17:15.885Z'
---
Spec: [[spec-settings-inventories]] IN1–IN6, [[spec-settings-small-collections]] SC1–SC6, [[spec-settings-collections]] § Shared building blocks.

One list component for every settings collection, in `src/renderer/src/components/settings/`. The mock drafts it at `scripts/mocks/settings-inventories/InventoryList.vue` (kept local; ask for it if you don't have it).

**`InventoryList`**, built on `UTable` with one shared row preset (no header row, `rounded-lg ring ring-default`):
- **Header:** the title (`type-section-label`), an optional count badge (`counted`), a description, a `toolbar` slot, and one refresh icon button whose tooltip names what it re-reads (IN5).
- **Notices and filter:** a `notices` slot for `UAlert`s, and a filter input once there are more than 6 items. It matches on a `searchText(item)` function, and a match inside a collapsed group opens that group.
- **Groups:** `{ id, label?, items, collapsible?, open? }`, each a muted label with its count. Collapsible groups start closed.
- **Add row:** an `add-row` slot rendered as the first table's `body-top` row.
- **Expand in place:** `expandable(item)` decides which rows expand. Only those rows get a `⌄` chevron and a pointer cursor. One row is open at a time, and the `#panel` slot holds the editor. Clicks inside the panel don't toggle the row. The panel fades and slides in, or only fades under `motion-reduce`. Expose `open(id)` and `close()`.
- **Drill mode:** a `drill` prop emits `open(item)` instead of expanding, and shows `›` or a `drillIcon(item)`. Build the hook now; Routing and Providers use it later.
- **States (IN4):** 3 skeleton rows inside the frame while loading, `UEmpty` (outline, sm) when empty, and an error `UAlert` with Retry that keeps rows already loaded.
- **Cell slots** (`<column>-cell`) pass straight through.

**`StatusDot`** has six states: `ok`, `busy` (pulses unless reduced motion is on), `idle`, `attention`, `failed`, `off`. The word goes in a tooltip and the aria-label. It's only for real run-time status (IN3).

Rules the component should make easy (IN2): one visible control per row, and a conditional action placed right before the status it relates to, not in its own column.

Done when: both components have unit tests (grouping, filter opening a collapsed group, one-open-at-a-time, the loading/empty/error states, drill emitting `open`), and they render correctly inside a `SettingsSection` after RS0. No tab uses them yet.
