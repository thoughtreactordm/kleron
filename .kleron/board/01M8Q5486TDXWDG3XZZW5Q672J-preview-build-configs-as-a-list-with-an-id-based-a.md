---
taskId: 01M8Q5486TDXWDG3XZZW5Q672J
title: 'Preview: build configs as a list with an id-based active config and env editor'
status: backlog
priority: medium
labels:
  - settings
  - preview
  - migration
workstream: WS45
workstreamId: WS45-5
dependsOn:
  - 01M8Q53CQE36KESQF8BSK5XE02
  - 01M8Q53MYA7VTBZC8TDF8VHZSC
order: 64
created: '2026-11-30T21:17:44.024Z'
updated: '2026-11-30T21:17:44.024Z'
---
Spec: [[spec-settings-small-collections]] PV1–PV7, plus SC1–SC6.

`SettingsPreview.vue` today has an "Active Config" dropdown plus hand-built bordered cards, with inputs always showing and keyed by array index. Deleting a config has no confirmation. Renaming the active config silently makes the first config active, because the active config is stored by **name**. `env` is stored but has no UI. "Open a project…" appears twice.

- **Order by scope** (PV1): global settings first (target folder, start on project open, default zoom, Inspection), then **Build configs**, headed with a project badge and "Saved for this project only."
- **The star picks the active config** (PV2), and the Active Config dropdown goes away.
- **Track the active config by id** (PV3): add `id` to `PreviewBuildConfig` (`src/shared/previewConfig.ts`). `PreviewConfigService` migrates existing per-folder JSON files by assigning ids and mapping `activeConfig` from name to id. A rename keeps the config active. Cover the migration with a test.
- **Row** (PV4): star, name (with a warning icon on a name error), then a right-aligned summary: the command in mono (truncated), a cwd badge if set, and an "N env" badge.
- **Panel** (PV5): Name (inline, with empty-name and duplicate-name errors), Command (stacked, mono), Working directory (stacked, mono, placeholder "(project root)"), Environment. Footer: Duplicate, then Delete, which is disabled with a tooltip when it's the last config.
- **Environment editor** (PV6): key = value rows. Keys are mono and upper-case. Values are masked, with a show/hide button, when the key matches `KEY|TOKEN|SECRET|PASSWORD|PASS`. Each row has a remove button, plus an "Add variable" button. Writes the existing `env`, and empty keys are dropped on save.
- **Add, Delete and Duplicate:** Add config appends and expands the new row (SC5). Delete happens straight away with Undo (SC4). Duplicate inserts the copy below the original and expands it.
- **One empty state** (PV7): with no project open, the Build configs section shows one `UEmpty` in place of the list. While `hasProject` is still loading, show a skeleton.

Done when: the active config survives a rename and an app restart, an existing project's saved configs migrate with the same config still active, the env variables reach the spawned dev server, and Undo restores a deleted config.
