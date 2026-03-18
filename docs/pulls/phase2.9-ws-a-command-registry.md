# Command registry, shortcut actions, and useCommandRegistry composable

**Branch:** `phase2.9/ws-a-command-registry`
**Card:** https://www.notion.so/327735a359b28125b53cd72372a78ff1
**Phase:** Phase 2.9 — QoL Polish Pass #2

## Summary

Seeds the command palette infrastructure — the shared `Command` type, a static registry derived from all menu actions, two new shortcut action bindings, and a reactive composable that merges the registry with resolved shortcuts at runtime.

- **New shortcut actions (`src/shared/shortcuts.ts`)** — Adds `commandPalette.toggle` (`ctrl_shift_p`) and `commandPalette.fileSearch` (`ctrl_p`) to the `ShortcutAction` union and `SHORTCUT_DEFAULTS` map, making them available to `useShortcuts().resolve()` and user override via `settings.shortcuts`.
- **Command registry (`src/shared/commands.ts`)** — Defines the `Command` interface (`id`, `label`, `category`, `shortcut?`, `action`, `icon?`), the `CommandCategory` union (`'Navigation' | 'File' | 'View' | 'Git' | 'Terminal' | 'Settings'`), and `COMMAND_SEED` — a static array of `CommandSeed` entries built by traversing the full `menuSchema`, mapping each `MenuActionId` to a category and icon.
- **`useCommandRegistry()` composable** — Reactive composable that initialises a `Ref<Command[]>` from `COMMAND_SEED`, runs `refreshShortcuts()` on creation to populate each entry's `shortcut` field via `useShortcuts().resolve()`, and exposes `registerAction(id, fn)` so callers can wire live handlers at runtime without re-creating the registry.
- **Settings keys** — Adds `commandPalette.maxResults` (number, default `10`) and `commandPalette.showIcons` (boolean, default `true`) to the settings schema interface, defaults, and metadata.

## Files Changed

- `src/shared/shortcuts.ts` — Added `commandPalette.toggle` and `commandPalette.fileSearch` to `ShortcutAction` union and `SHORTCUT_DEFAULTS`
- `src/shared/commands.ts` — New file: `Command` interface, `CommandCategory` union, `CommandSeed` type, `COMMAND_SEED` array seeded from `menuSchema`
- `src/renderer/src/composables/useCommandRegistry.ts` — New file: reactive command registry composable with shortcut resolution and `registerAction`
- `src/shared/settings/schema.ts` — Added `commandPalette.maxResults` and `commandPalette.showIcons` to interface, `SETTINGS_DEFAULTS`, and `SETTINGS_METADATA`

## Test Plan

- [ ] Import `useCommandRegistry` in a component — verify TypeScript reports `commands` as `Ref<Command[]>` with no type errors
- [ ] Call `useCommandRegistry().commands.value` — verify all 17 menu actions are present (file:new, file:open, file:openRecent, file:save, file:saveAs, file:close, edit:undo, edit:redo, edit:cut, edit:copy, edit:paste, view:explorer, view:terminal, view:settings, go:back, go:forward, go:file, help:about)
- [ ] Inspect `commands.value` entries for `view:terminal` and `view:explorer` — verify `shortcut` is populated (`ctrl_\`` and `ctrl_shift_e` respectively)
- [ ] Inspect a `go:back` entry — verify `shortcut` is `undefined` (no default binding)
- [ ] Call `registerAction('file:open', fn)` — verify the entry's `action` field is updated to `fn`
- [ ] Confirm `commandPalette.maxResults` and `commandPalette.showIcons` are readable via `useSettingsStore().get(...)` without TypeScript errors
- [ ] Verify no command palette UI has been added — this card is infrastructure only
