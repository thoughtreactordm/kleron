# WS-A-1: Shared Settings Schema & Types

**Branch:** `phase2.75/ws-a1-settings-schema`
**Card:** https://www.notion.so/325735a359b281dfbefdc6d6f035ec2b
**Phase:** Phase 2.75 — Settings Audit and Improvement

## Summary

Foundation for the entire Phase 2.75 settings infrastructure — a single TypeScript source of truth defining every user-configurable setting.

- **SettingsSchema interface** — flat dot-notation keys (`editor.fontSize`, `appearance.primaryColor`, etc.) mapped to their value types, with JSDoc on every key for editor IntelliSense. Covers all 7 setting groups plus a shortcuts placeholder.
- **SETTINGS_DEFAULTS** — fully typed defaults object satisfying `SettingsSchema`, ready for use by the main-process SettingsService (WS-A-2) and Pinia store (WS-A-4).
- **SETTINGS_METADATA** — const array of per-key metadata (`key`, `valueType`, `default`, `description`, `group`, optional `enum`/`min`/`max`) for driving validation and Settings UI generation.
- **TailwindColor / TailwindNeutral unions** — 17 chromatic + 9 neutral Tailwind 4.2 palette names for the appearance color pickers.
- **Barrel re-export** — `@shared/settings` importable from main, preload, and renderer with no circular dependencies.

## Files Changed

- `src/shared/settings/schema.ts` — new; SettingsSchema interface, SETTINGS_DEFAULTS, SETTINGS_METADATA, TailwindColor, TailwindNeutral, SettingsGroup, SettingMetadata types
- `src/shared/settings/index.ts` — new; barrel re-export
- `CLAUDE.md` — updated Active Task Context with Phase 2.75 orchestration and Kanban links

## Test Plan

- [ ] `SettingsSchema` interface covers all settings from the orchestration doc (startup: 1, general: 2, editor: 21, terminal: 8, appearance: 6, explorer: 3, git: 4, shortcuts: 1)
- [ ] `SETTINGS_DEFAULTS` object satisfies the full `SettingsSchema` type (tsc compiles without error)
- [ ] Per-key metadata array includes key, valueType, default, description, and constraints for every setting (46 entries)
- [ ] `TailwindColor` lists all 17 Tailwind chromatic colors; `TailwindNeutral` lists all 9 neutral colors
- [ ] Barrel re-export works: `import { SettingsSchema, SETTINGS_DEFAULTS } from '@shared/settings'` resolves in both tsconfig.node.json and tsconfig.web.json
- [ ] No circular dependencies; schema.ts has zero imports
