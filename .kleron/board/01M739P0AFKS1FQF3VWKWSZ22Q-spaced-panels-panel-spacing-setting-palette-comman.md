---
taskId: 01M739P0AFKS1FQF3VWKWSZ22Q
title: 'Spaced panels: Panel spacing setting, palette commands, docs'
status: in-review
priority: medium
labels:
  - spaced-panels
  - ui-2-0
workstream: WS9
workstreamId: WS9-34
dependsOn:
  - 01M739N78T11BR2AA61SZFQ9HJ
order: 8
created: '2026-11-10T17:56:49.614Z'
updated: '2026-11-11T03:59:32.273Z'
---
Spec: [[spec-spaced-panels]], §5.9, §6 unit 9. S2, S20.

Branch `ws9/spaced-panels-settings` from `experiment/ui-2-0`. Merge it back locally (S18).

## Scope
- `SettingsAppearance.vue`: add a "Panel spacing" control beside "Customize tokens", marked **experimental**. Options are Flush (0), Snug (4px) and Comfortable (8px). It writes `theme.overrides['shape.panelGap']`. Custom values still go through the token editor, and the control should show a custom value when one is set.
- It shows in **every** experience mode (S20). There's no settings-schema key and no tier entry (S2), because the value lives in `theme.overrides`.
- Command palette: `Panel Spacing: Flush`, `Panel Spacing: Snug` and `Panel Spacing: Comfortable`, following the standing palette policy.
- Use Nuxt UI components, not hand-rolled controls. A segmented `UTabs` or `USelect` follows house style.
- Docs: update [[spec-theme-token-layer]] with `surface.canvas` and `shape.panelGap`.

## Done when
- The control works in Lite, Nimble and Advanced.
- The three palette commands write the override and update the layout live.
- `npm run lint && npm run typecheck` is green.
