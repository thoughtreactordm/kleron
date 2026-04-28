# Decompose Settings.vue into per-section components

**Branch:** `m25/wsc-settings-decompose`
**Card:** https://www.notion.so/34c735a359b281929938c99738cd5649
**Phase:** M2.5 QoL Polish | WS-C: Settings Panel

## Summary

Break the monolithic `Settings.vue` (~2430 lines) into 15 standalone section components, each owning its computed getters/setters and template controls, hosted by a rewritten `SettingsPanel.vue` with sidebar navigation.

- **Shared wrapper** — `SettingsSection.vue` provides consistent layout (label, description, default slot) for all sections
- **15 section components** — One per sidebar section (General, Startup, Appearance, Editor, Terminal, Layout, Chat, AI, PiAgent, Preview, Builder, Wellbeing, Widgets, Shortcuts) plus `SettingsSection.vue` as the shared container
- **SettingsPanel.vue rewrite** — Now acts as host: sidebar navigation, section switching via `v-if`/`v-else-if`, Ollama model fetch on AI section activation
- **Monolith deleted** — `Settings.vue` removed with no dead code remaining

## Files Changed

- `src/renderer/src/components/panels/SettingsPanel.vue` — rewritten as host with sidebar nav and section rendering
- `src/renderer/src/components/settings/SettingsSection.vue` — new shared container component
- `src/renderer/src/components/settings/SettingsGeneral.vue` — new section: workspace root, file explorer root
- `src/renderer/src/components/settings/SettingsStartup.vue` — new section: auto-open panels on launch
- `src/renderer/src/components/settings/SettingsAppearance.vue` — new section: primary color, font sizes
- `src/renderer/src/components/settings/SettingsEditor.vue` — new section: Monaco editor settings
- `src/renderer/src/components/settings/SettingsTerminal.vue` — new section: shell, font, scrollback, cursor
- `src/renderer/src/components/settings/SettingsLayout.vue` — new section: layout presets
- `src/renderer/src/components/settings/SettingsChat.vue` — new section: chat agent/model selection
- `src/renderer/src/components/settings/SettingsAI.vue` — new section: API keys, Ollama config
- `src/renderer/src/components/settings/SettingsPiAgent.vue` — new section: PiAgent toggle and API key
- `src/renderer/src/components/settings/SettingsPreview.vue` — new section: preview dev server, framework
- `src/renderer/src/components/settings/SettingsBuilder.vue` — new section: builder mode toggle
- `src/renderer/src/components/settings/SettingsWellbeing.vue` — new section: break reminders, focus mode
- `src/renderer/src/components/settings/SettingsWidgets.vue` — new section: widget directory
- `src/renderer/src/components/settings/SettingsShortcuts.vue` — new section: keyboard shortcut editor
- `src/renderer/src/views/Settings.vue` — deleted (replaced by decomposed components)

## Test Plan

- [ ] Each section is a standalone `.vue` component in `components/settings/`
- [ ] `SettingsSection.vue` provides consistent wrapper with header, description, and content slot
- [ ] `SettingsPanel.vue` imports and renders all 15 section components
- [ ] All existing settings behavior preserved — toggle a setting in each section and verify it persists
- [ ] Each section component owns its computed getters/setters for its schema keys
- [ ] Old `Settings.vue` is deleted with no remaining references
- [ ] No unused imports or dead code in any new component
- [ ] Sidebar navigation switches between sections correctly
- [ ] Ollama model list auto-fetches when switching to AI section
