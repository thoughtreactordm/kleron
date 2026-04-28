# Audit schema.ts vs Settings UI — remove dead entries, verify M1/M2 wiring

**Branch:** `m25/wsc-settings-audit`
**Card:** https://www.notion.so/34c735a359b281a0a53bf6f168939b44
**Phase:** M2.5 QoL Polish — WS-C: Settings Panel

## Summary

Two-way audit of `schema.ts` against Settings UI section components. Removed 11 dead schema keys for features deleted during the pivot, wired one missing UI control, and verified all 7 M1/M2 settings are properly surfaced.

- **Removed 11 dead schema keys** — `explorer.showHidden`, `explorer.sortBy`, `explorer.sortDirection` (3); `git.autoFetch`, `git.autoFetchInterval`, `git.showInlineBlame`, `git.diffSide` (4); `timeline.panelOpen`, `timeline.panelWidth` (2); `commandPalette.maxResults`, `commandPalette.showIcons` (2). All lacked both consumers and UI controls — leftover from pre-pivot views.
- **Removed dead SettingsGroup entries** — `'explorer'` and `'git'` removed from the `SettingsGroup` type union and their `SETTINGS_METADATA` entries purged.
- **Wired missing `terminal.shiftEnterNewline` toggle** — Schema key existed and was consumed by `TerminalTab.vue`, but had no UI control. Added toggle to `SettingsTerminal.vue`.
- **Verified 7 M1/M2 settings** — `layout.activePreset` (SettingsLayout), `layout.customLayouts` (programmatic in layout store), `layout.rememberPerProject` (SettingsLayout), `editor.externalCommand` (SettingsEditor), `editor.externalArgs` (SettingsEditor), `preview.configs` (SettingsPreview), `preview.activeConfig` (SettingsPreview). All confirmed wired.

## Files Changed

- `src/shared/settings/schema.ts` — Removed 11 dead keys from `SETTINGS_SCHEMA`, `SETTINGS_DEFAULTS`, and `SETTINGS_METADATA`; removed `'explorer'` and `'git'` from `SettingsGroup` type
- `src/renderer/src/components/settings/SettingsTerminal.vue` — Added toggle for `terminal.shiftEnterNewline` setting

## Test Plan

- [ ] Open Settings panel and verify no sections reference explorer, git (version control), or command palette settings
- [ ] Verify `terminal.shiftEnterNewline` toggle appears in the Terminal section and persists when toggled
- [ ] Verify layout settings (activePreset, rememberPerProject) appear in Layout section
- [ ] Verify editor settings (externalCommand, externalArgs) appear in Editor section
- [ ] Verify preview settings (configs, activeConfig) appear in Preview section
- [ ] Open `settings.json` via "Edit settings.json" and confirm no dead keys are present in the defaults
- [ ] Run typecheck (`npm run typecheck`) — passes clean
- [ ] Run build (`npm run build`) — passes clean
