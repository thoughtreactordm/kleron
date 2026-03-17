# WS-C-1: Editor & General Settings Panel Expansion

**Branch:** `phase2.75/ws-c1-editor-settings`
**Card:** https://www.notion.so/325735a359b28172b8f4c1e70c6b12ba
**Phase:** Phase 2.75 — Settings Audit and Improvement

## Summary

Expands the Editor settings panel with all 18 new `editor.*` settings wired reactively to Monaco `updateOptions()`, implements `formatOnSave` and `autoSave` as app-level behaviors in the code editor, and adds `general.confirmBeforeCheckout` to the General panel.

- **Monaco options expansion** — Replaces the minimal `monacoOptions` computed in `CodeTab.vue` (which only covered `automaticLayout`, `minimap`, `fontSize`, `fontFamily`) with a comprehensive computed covering all new `editor.*` settings. VueMonacoEditor watches this prop and calls `updateOptions()` reactively on any change, so all open editors update immediately. Theme is intentionally kept on the separate `:theme` prop to avoid conflicts with `useThemeSync`'s `monaco.editor.setTheme()` path.
- **`formatOnSave` wiring** — When enabled, `saveTab()` awaits `editor.action.formatDocument` before writing the file. Silently skips if no formatter is registered for the language.
- **`autoSave` wiring** — `afterDelay` mode debounces saves via `setTimeout` reset on every content change, using `editor.autoSaveDelay` as the interval. `onFocusChange` mode triggers `saveTab()` on Monaco's `onDidBlurEditorText` event, checked live against the current setting at blur time. Timer is cleaned up on component unmount.
- **Editor settings panel UI** — Organizes all 21 editor settings (3 existing + 18 new) into five labeled groups: Font, Display, Cursor, Behavior, Auto-save. `autoSaveDelay` is conditionally rendered with `v-if="autoSave === 'afterDelay'"`. All controls use `useSettingsStore` two-way computed pattern.
- **`general.confirmBeforeCheckout`** — Adds a toggle to the General section wired to the existing schema key.

## Files Changed

- `src/renderer/src/components/code/CodeTab.vue` — Expanded `monacoOptions` computed with all new editor settings; added `editorRef`, `formatOnSave` pre-save formatting, `autoSave` debounce and blur-triggered save, timer cleanup on unmount
- `src/renderer/src/views/Settings.vue` — Expanded Editor section into five groups (Font, Display, Cursor, Behavior, Auto-save) with all 18 new controls; added `confirmBeforeCheckout` to General section; updated section description; added items arrays for all enum selects

## Test Plan

- [ ] Open the Editor settings panel — verify controls are grouped into Font, Display, Cursor, Behavior, and Auto-save sections
- [ ] Toggle **Minimap** off — the minimap disappears from open editors immediately; toggle back on to restore
- [ ] Change **Word Wrap** to "On" — long lines wrap in open editors immediately
- [ ] Change **Line Numbers** to "Relative" — line numbers change to relative mode immediately
- [ ] Change **Tab Size** to 4 — verify indentation uses 4-space tabs in the editor
- [ ] Toggle **Insert Spaces** off — pressing Tab inserts a tab character instead of spaces
- [ ] Toggle **Bracket Pair Colorization** off — bracket color highlights disappear
- [ ] Change **Render Whitespace** to "All" — spaces and tabs render as visible characters
- [ ] Change **Cursor Blinking** to "Solid" — cursor stops blinking
- [ ] Change **Cursor Style** to "Block" — cursor changes to block shape
- [ ] Toggle **Smooth Scrolling** on — editor scrolling animates smoothly
- [ ] Toggle **Sticky Scroll** off — sticky scope headers disappear from the editor top
- [ ] Toggle **Indentation Guides** off — indentation guide lines disappear
- [ ] Toggle **Bracket Pair Guides** off — bracket pair guide lines disappear
- [ ] Toggle **Code Folding** off — fold icons disappear from the gutter
- [ ] Toggle **Linked Editing** on — editing an HTML opening tag updates the closing tag
- [ ] Toggle **Format on Save** on — save a dirty file (Ctrl+S) and verify it is formatted (if a formatter exists for the language)
- [ ] Set **Auto Save** to "After Delay" — verify `autoSaveDelay` input appears; edit a file and wait for it to auto-save without pressing Ctrl+S
- [ ] Set **Auto Save** to "On Focus Change" — edit a file and click away from the editor; verify the file auto-saves
- [ ] Set **Auto Save** back to "Off" — verify `autoSaveDelay` input disappears
- [ ] Open the General settings panel — verify **Confirm before checkout** toggle is present and toggles the setting
- [ ] Restart the app — verify all changed editor and general settings persist across restarts
- [ ] Verify no regressions: existing font family, font size, and color theme controls still work; Match UI and theme switching still apply correctly
