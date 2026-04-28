# Add Settings search (VS Code-style filter across all sections)

**Branch:** `m25/wsc-settings-search`
**Card:** https://www.notion.so/34c735a359b2815593d6d96ec4d24953
**Phase:** M2.5 QoL Polish | WS-C: Settings Panel

## Summary

Adds a VS Code-style search input to the Settings panel that filters sections and individual controls by label, description, and section name, plus fixes the settings.json "open in editor" button that broke after the EditorPanel migration.

- **Settings search composable** — New `useSettingsSearch` composable with a registry of ~80 searchable entries mapping every settings control to its section, label, and description. Computed matching filters entries by query against label text, description text, and section name.
- **SettingsPanel search UI** — Search input always visible at top. When a query is active, the sidebar hides and all matching sections render in a single scrollable view. Match count displayed below input. "No settings found" empty state with icon and message. Escape key and clear button restore normal view.
- **Section-level filtering** — 11 section components accept an optional `filter: Set<string> | null` prop. Individual controls use `v-show` for field-level filtering. Grouped sections (Editor, Terminal, Wellbeing) hide sub-group headers when no fields in the group match. Dynamic sections (Shortcuts, Widgets, PiAgent) show/hide at the section level.
- **Settings.json editor button fix** — `useEditorPanel.openFile()` now accepts an optional `content` parameter that skips the `fs:readFile` IPC call, bypassing the project-directory security check for files outside the workspace (like settings.json in user data).

## Files Changed

- `src/renderer/src/composables/useSettingsSearch.ts` — New composable: searchable settings registry and computed match logic
- `src/renderer/src/composables/useEditorPanel.ts` — Added optional `content` param to `openFile()` to skip IPC read
- `src/renderer/src/components/panels/SettingsPanel.vue` — Search input, scroll-based filtered view, settings.json button wiring
- `src/renderer/src/components/settings/SettingsGeneral.vue` — Accept `filter` prop, field-level `v-show`
- `src/renderer/src/components/settings/SettingsAppearance.vue` — Accept `filter` prop, group-level and field-level filtering
- `src/renderer/src/components/settings/SettingsEditor.vue` — Accept `filter` prop, group-level and field-level filtering
- `src/renderer/src/components/settings/SettingsTerminal.vue` — Accept `filter` prop, group-level and field-level filtering
- `src/renderer/src/components/settings/SettingsChat.vue` — Accept `filter` prop, field-level `v-show`
- `src/renderer/src/components/settings/SettingsAI.vue` — Accept `filter` prop, section-level filtering
- `src/renderer/src/components/settings/SettingsPreview.vue` — Accept `filter` prop, section-level filtering
- `src/renderer/src/components/settings/SettingsStartup.vue` — Accept `filter` prop, field-level `v-show`
- `src/renderer/src/components/settings/SettingsLayout.vue` — Accept `filter` prop, field-level `v-show`
- `src/renderer/src/components/settings/SettingsWellbeing.vue` — Accept `filter` prop, group-level and field-level filtering
- `src/renderer/src/components/settings/SettingsBuilder.vue` — Accept `filter` prop, field-level `v-show`

## Test Plan

- [ ] Search input renders at top of Settings panel and is always visible
- [ ] Typing in search filters to show only matching settings/sections
- [ ] Matches work against setting label text, description text, and section name
- [ ] Sections with no matching settings are hidden entirely
- [ ] "No settings found" message appears when search yields zero matches
- [ ] Clearing search (Escape key or clear button) restores full settings view
- [ ] Search results update as user types (responsive, no perceptible lag)
- [ ] Escape key clears the search input
- [ ] Settings.json button opens the file in EditorPanel without "path outside project" error
