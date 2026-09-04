---
taskId: 01M1PD14E3HKWDJRGAM41V13AE
title: explorer.hideIgnoredFiles setting + Explorer header toggle
status: in-review
priority: medium
labels:
  - explorer
  - settings
workstream: WS19
workstreamId: WS19-2
dependsOn:
  - 01M1PD0WKJJ51WB3EEA0PAWDC4
order: 1
created: '2026-09-04T14:26:43.266Z'
updated: '2026-09-04T15:17:11.588Z'
---
Let ignored files be hidden outright, not just dimmed.

## Work

- New key `explorer.hideIgnoredFiles` (boolean, default `false`) in `src/shared/settings/schema.ts` — schema first, per the established convention.
- Wire it into the Explorer settings tab component (computed getter/setter, control, description). The schema alone does not surface in the UI.
- Toggle affordance in the `FileExplorer.vue` header, alongside the existing `InsightsPopover` button.
- Command palette entry **Toggle Ignored Files** bound to `ctrl_k ctrl_i` in `src/shared/shortcuts.ts` (the `ctrl_k` chord family is already established).

Depends on WS19-1 because until `status: 'ignored'` is actually produced there is nothing to filter on.

**File-overlap caution:** touches `src/shared/settings/schema.ts`. Serialize against WS19-14 and any other card adding a settings key.

## Verify

Toggling the setting adds/removes ignored entries from the tree; the shortcut and palette entry both fire. `npm run lint && npm run typecheck`.

Spec §5, §8 — `.kleron/wiki/spec-workspaces.md`
