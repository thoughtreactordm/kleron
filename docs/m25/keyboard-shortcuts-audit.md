# Keyboard Shortcuts — Audit & Convention Reference

> **Card:** M25-8 · Audit shortcut bindings and remove dead shortcuts
> **Date:** 2026-04-26
> **Branch:** `m25/wsb-audit-shortcuts`

## Audit Summary

All 12 registered shortcuts in `src/shared/shortcuts.ts` are **live** — every action
maps to an existing handler. No dead shortcuts were found for removed views
(`/code`, `/review`, `/build`) or the builder WYSIWYG pipeline; those bindings were
already cleaned up during the M1 pivot.

One hardcoded shortcut (**F1** → command palette) existed outside the registry and has
been added to `shortcuts.ts` as part of this card so it is now user-customizable.

## Shortcut Catalog

### Registered Shortcuts (user-customizable via Settings → Keyboard Shortcuts)

| Key Combo | Action ID | Description | Modifier Group |
|-----------|-----------|-------------|----------------|
| `Ctrl+`` | `terminal.toggle` | Toggle terminal panel | `Ctrl` — primary toggles |
| `Ctrl+B` | `fileExplorer.toggle` | Toggle file explorer | `Ctrl` — primary toggles |
| `Ctrl+O` | `project.open` | Open project folder | `Ctrl` — primary actions |
| `Ctrl+I` | `commandPalette.chatRun` | Command palette (chat mode) | `Ctrl` — primary actions |
| `Ctrl+P` | `commandPalette.fileSearch` | Command palette (file search) | `Ctrl` — primary actions |
| `Ctrl+,` | `settings.toggle` | Toggle settings | `Ctrl` — primary actions |
| `Ctrl+Shift+E` | `fileExplorer.toggleAlt` | Toggle file explorer (alt) | `Ctrl+Shift` — panel toggles |
| `Ctrl+Shift+T` | `timeline.toggle` | Toggle timeline panel | `Ctrl+Shift` — panel toggles |
| `Ctrl+Shift+G` | `git.toggle` | Toggle git panel | `Ctrl+Shift` — panel toggles |
| `Ctrl+Shift+M` | `markdown.toggle` | Toggle markdown panel | `Ctrl+Shift` — panel toggles |
| `Ctrl+Shift+D` | `editor.toggle` | Toggle editor panel | `Ctrl+Shift` — panel toggles |
| `Ctrl+Shift+V` | `preview.toggle` | Toggle preview panel | `Ctrl+Shift` — panel toggles |
| `Ctrl+Shift+I` | `insights.toggle` | Toggle insights panel | `Ctrl+Shift` — panel toggles |
| `Ctrl+Shift+N` | `project.openAlt` | Open project (alt) | `Ctrl+Shift` — general |
| `Ctrl+Shift+P` | `commandPalette.toggle` | Command palette (command mode) | `Ctrl+Shift` — palette |
| `Ctrl+Shift+Backspace` | `contextCards.clearAll` | Clear all context cards | `Ctrl+Shift` — destructive |
| `Ctrl+Alt+P` | `commandPalette.terminalRun` | Command palette (terminal mode) | `Ctrl+Alt` — palette variant |
| `F1` | `commandPalette.f1` | Command palette (command mode) | Function key — universal help |

### Menu Accelerators (Electron native menu — macOS only)

These mirror the registered shortcuts above via `src/shared/menuSchema.ts` `kbds` arrays.
They are converted to Electron accelerator format by `kbdsToAccelerator()` in `src/main/index.ts`.

| Menu Item | Accelerator | Menu |
|-----------|-------------|------|
| New | `Ctrl+Shift+N` | File |
| Open… | `Ctrl+O` | File |
| File Explorer | `Ctrl+Shift+E` | View |
| Timeline Panel | `Ctrl+Shift+T` | View |
| Terminal Panel | `Ctrl+`` | View |
| Markdown Panel | `Ctrl+Shift+M` | View |
| Git Panel | `Ctrl+Shift+G` | View |
| Editor Panel | `Ctrl+Shift+D` | View |
| Preview Panel | `Ctrl+Shift+V` | View |
| Insights Panel | `Ctrl+Shift+I` | View |
| Settings | `Ctrl+,` | View |

### Component-Local Handlers (not global shortcuts)

These are `@keydown` handlers scoped to specific input elements — not eligible for
the global shortcut registry.

| Key | Component | Context |
|-----|-----------|---------|
| Enter | `FileTreeNode.vue` | Commit rename / create |
| Enter | `FileExplorer.vue` | Commit root-level create |
| Enter | `TerminalPanel.vue` | Commit tab rename |
| Escape | `TerminalPanel.vue` | Cancel tab rename |
| Enter | `BottomBar.vue` | Confirm branch create |
| Enter | `TopMenu.vue` | Confirm save preset |
| Enter | `PreviewPanel.vue` | Navigate to URL |
| Enter | `InsightsPopover.vue` | Run query |
| Enter | `GagGifPickerModal.vue` | Run GIF search |
| Enter | `RoundPart.vue` | Open file |
| Backspace/Tab/Enter | `CommandPalette.vue` | Mode switching, agent select, run |
| Arrow keys | `Chat.vue` | Prompt history navigation |

## Modifier Key Conventions

These conventions are derived from the current binding set and should be followed
when adding shortcuts in subsequent WS-B cards.

| Modifier | Convention | Examples |
|----------|-----------|----------|
| **Ctrl** | Primary single-key actions and toggles | `Ctrl+B` (explorer), `Ctrl+O` (open), `Ctrl+P` (file search) |
| **Ctrl+Shift** | Panel toggles, palette, and secondary actions | `Ctrl+Shift+E` (explorer alt), `Ctrl+Shift+T` (timeline), `Ctrl+Shift+P` (palette) |
| **Ctrl+Alt** | Palette mode variants | `Ctrl+Alt+P` (terminal mode) |
| **Ctrl+Shift+Backspace** | Destructive / bulk-clear actions | Clear all context cards |
| **F-keys** | Universal well-known bindings | `F1` (help / command palette) |

### Guidelines for new shortcuts

1. **Panel toggles** should use `Ctrl+Shift+<letter>` — the established pattern.
2. **Primary actions** (open, save, search) use `Ctrl+<letter>`.
3. **Command palette variants** use `Ctrl+Alt+<letter>` to avoid colliding with `Ctrl+Shift`.
4. **Destructive actions** should require `Ctrl+Shift` minimum to prevent accidental triggers.
5. **All new shortcuts** must be added to `src/shared/shortcuts.ts` (`ShortcutAction` type + `SHORTCUT_DEFAULTS`) so they appear in the Settings rebinding UI.
6. **Avoid** `Ctrl+S`, `Ctrl+C`, `Ctrl+V`, `Ctrl+X`, `Ctrl+Z`, `Ctrl+Y` — these are reserved for native OS / editor operations.
7. **Avoid** `Ctrl+W`, `Ctrl+Q`, `Ctrl+N` — these may be intercepted by Electron / the OS before reaching the renderer.

## Conflict Check

No conflicts found. All default bindings map to unique key combinations. The
`KeyboardShortcutsSettings.vue` component enforces conflict detection at rebind time
for user overrides.

## Architecture Notes

**Registration chain:**
1. `src/shared/shortcuts.ts` — `ShortcutAction` type + `SHORTCUT_DEFAULTS`
2. `src/renderer/src/composables/useShortcuts.ts` — merges defaults with user overrides
3. `src/renderer/src/App.vue` — capture-phase listener (palette shortcuts) + `defineShortcuts()` (panel toggles)
4. `src/renderer/src/components/TopMenu.vue` — `defineShortcuts()` (settings toggle)
5. `src/shared/menuSchema.ts` — `kbds` arrays for Electron native menu
6. `src/renderer/src/components/KeyboardShortcutsSettings.vue` — rebinding UI with conflict detection
