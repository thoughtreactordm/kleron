---
taskId: 01M8Q5329SWZMX7RN0228NJ4A3
title: Scope SettingsSection row styling to UFormField (RS0)
status: backlog
priority: high
labels:
  - settings
  - css
workstream: WS45
workstreamId: WS45-1
order: 60
created: '2026-11-30T21:17:05.208Z'
updated: '2026-11-30T21:17:05.208Z'
---
Spec: [[spec-settings-routing]] RS0 (with the amendment) and [[spec-settings-inventories]] § RS0 correction.

`SettingsSection.vue` turns every `[data-slot='root']:has(> [data-slot='wrapper'])` on the page into a striped two-column settings row. `UCheckbox`, `USwitch` with a label, `URadioGroup` and `UAlert` share those slot names, so any of them nested in a card or list row gets the row layout. A checkbox's label ends up floating mid-card, and an alert splits into two columns.

- Change every row selector in `SettingsSection.vue` (the grid, the even-row stripe, label bold, description size, the control column, the slider width, the stacked-row rules, both narrow-width stacks) to match only a `UFormField`:
  `[data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])`.
  The simpler `:first-child` version isn't enough, because an icon-less `UAlert` also has `data-orientation` and a first-child wrapper. Only `UFormField` puts a `labelWrapper` inside its first-child wrapper.
- Keep `.settings-row-stacked` as the opt-in. Don't add a `.settings-row-plain` opt-out until something needs it.
- Leave the label/description props alone (unused, but out of scope).

Done when: a before/after screenshot of every settings tab (the headless Electron harness) shows no change to real settings rows, and a `UCheckbox`, a labelled `USwitch` and a `UAlert` placed inside a `UCard` on a settings page keep their own layout.
