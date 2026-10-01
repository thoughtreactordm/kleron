---
taskId: 01M37NY917H47P08CM6HTA4F7F
title: >-
  Mode core: experience.mode, metadata tiers, layered settings resolution,
  migration, governance test
status: in-review
priority: high
labels:
  - experience-modes
  - settings
workstream: WS24
workstreamId: WS24-1
effort: high
order: 0
created: '2026-09-23T17:45:14.021Z'
updated: '2026-09-29T14:33:14.768Z'
---
**Goal:** The foundation for everything else in WS24. It introduces the mode setting, lets settings metadata declare tiers, and inserts a mode-default layer between the base defaults and user overrides in both processes. **All new WS24 settings keys land in this card**, so the downstream cards can then run in parallel without colliding in the schema. Spec: [[spec-experience-modes]] § 4.1.

### Scope
- `src/shared/settings/modes.ts`:
  - `ExperienceMode = 'lite' | 'nimble' | 'advanced'` and `MODE_ORDER`
  - `resolveModeDefaults(mode): Partial<SettingsSchema>` (derived from metadata; memoize per mode)
  - `resolveDefault(key, mode)`
  - Shared mode labels/descriptions for WS24-4/5/6
  - Re-export from the `schema.ts` barrel.
- `SettingMetadata` (`types.ts`) gains `tier?: { min: ExperienceMode } | { values: Partial<Record<ExperienceMode, V>> } | 'ungated'`. `{ min }` applies only to booleans: the key is `false` in modes below `min`, and the base default applies at and above it. **Advanced never adds a layer.**
- New settings in `types.ts` / `defaults.ts` / `metadata.ts` (not `schema.ts`):
  - `experience.mode`: `ExperienceMode | 'unset'`, default `'unset'`. Sentinel, not `''` ([[reka-select-no-empty-value]]).
  - `layout.allowEditorMode`: true, min nimble (WS24-3)
  - `chat.allowMultipleChats`: true, min nimble (WS24-3)
  - `panels.enabled.<id>` for editor, terminal, git, preview, agents, insights, media, wellbeing, ouro, widget: true, tiers per the spec table (ouro/widget min advanced; media/wellbeing min lite; the rest min nimble) (WS24-2)
  - `workspaces.enabled`: true, min **advanced** (WS24-10)
  - `chat.allowFafo`: true, min nimble (WS24-9)
  - `chat.showEffortPicker`: true, min nimble (WS24-9)
  - `chat.effortCeiling`: `'low'|'medium'|'high'|'xhigh'|'max'|'ultracode'|'unlimited'`, base `'unlimited'`, tier `{ values: { lite: 'medium' } }` (WS24-9)
  - `chat.allowAutoPermission`: true, min nimble (WS24-9)
  - Tiers on existing keys: `agents.preview.control` min advanced. Kanban/wiki/artifacts stay lite-level (i.e. `'ungated'` or min lite).
- `SettingsService` (`src/main/services/SettingsService.ts`):
  - `get` / `getAll` resolve `{...SETTINGS_DEFAULTS, ...resolveModeDefaults(mode), ...userOverrides}`. The mode itself is read from overrides.
  - `set` already keeps explicit values equal to the default; keep that (it's required for layering).
  - Add `getOverrideKeys()` and expose it via IPC + preload (`settings:getOverrideKeys`). Include the override key list in the `changed` broadcast, or expose a separate getter; pick whichever the renderer store needs.
- Renderer `useSettingsStore` (`src/renderer/src/stores/settings.ts`): the optimistic `reset` and the `{...SETTINGS_DEFAULTS, ...}` merges use `resolveDefault(key, mode)`. Expose `overrideKeys` and `mode`.
- `migrate.ts`: if `onboarding.completed === true` and there is no `experience.mode` → `'advanced'`.
- **Governance test** (`src/shared/settings/__tests__/`): every metadata key matching `/\.enabled$/`, `panels.enabled.*`, or `chat.allow*` / `chat.show*` must declare `tier` (or `'ungated'`). A second assertion covering every non-internal `PANEL_METADATA` entry lands in WS24-2.
- Add a rule to `AGENTS.md` next to the standing policy that each milestone ships its own settings: *every new feature flag and panel ships its `minTier`*.

### Tests
- `modes.test.ts`: `resolveModeDefaults` for all three modes; Advanced is `{}`; per-mode `values` override (`chat.effortCeiling`).
- `migrate.test.ts`: completed → advanced; not completed → stays unset; an existing mode is untouched.
- SettingsService layering: an override survives a mode switch; `reset` falls back to the mode default, not the base.

### Verify
- A settings.json with `experience.mode: "lite"` makes `getAll()` report `panels.enabled.git === false` and `chat.effortCeiling === 'medium'`. Setting git `true` persists as an override, and switching to Advanced keeps it.
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
Push → in-review.
