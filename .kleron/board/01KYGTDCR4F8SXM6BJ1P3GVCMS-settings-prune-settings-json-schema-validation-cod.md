---
taskId: 01KYGTDCR4F8SXM6BJ1P3GVCMS
title: Settings prune + settings.json schema validation (codemirror-json-schema)
status: in-review
priority: medium
labels:
  - editor
  - renderer
  - codemirror
  - settings
workstream: WS15
workstreamId: WS15-9
dependsOn:
  - 01KYGTA2Y2MHXAT1HC7A7CKRNM
  - 01KYGTATN5PR7RT3PG0RT1W8ER
  - 01KYGTBRWVQE6DQ988HY610441
effort: medium
order: 1
created: '2026-07-27T03:38:04.419Z'
updated: '2026-07-28T15:05:53.587Z'
---
**Agent:** _tbd_ (effort: medium) · execute the settings disposition table; no orphaned keys, no dead UI.

**Goal:** The `editor.*` schema matches what the CodeMirror editor actually does — Monaco-only keys deleted, merged keys migrated, new keys fully surfaced — and settings.json editing keeps schema validation via `codemirror-json-schema`.

### Scope
- Execute [[spec-codemirror-editor]] §5 disposition table across `src/shared/settings/{types,defaults,metadata}.ts`: cut `minimap`, `stickyScroll`, `theme`, `mouseWheelZoom`, `smoothScrolling`, `cursorStyle`, `bracketPairColorization`, `guides.bracketPairs`, `linkedEditing`, `formatOnType`, `snippetSuggestions`; merge `autoClosingBrackets`+`autoClosingQuotes` → `autoClosingPairs`; simplify `renderWhitespace` + suggestion cluster + `cursorBlinking`; `wordWrap` drops `bounded`.
- Stored-value migration for renamed/merged keys in `src/main/services/SettingsService.ts` (or existing migration path) — old persisted values must not error.
- `src/renderer/src/components/settings/SettingsEditor.vue` rework: controls track the final schema (remove dead controls, add any not shipped by earlier cards); update `useSettingsSearch` metadata.
- settings.json editing (`SettingsContent.vue` open-as-file path): add `codemirror-json-schema` wired to the generated settings schema — completion + hover + validation replacing the Monaco JSON worker's `registerSettingsJsonSchema()`.
- Check `src/main/store/schema.ts` + `settingsHandlers.ts` for references to cut keys.

### Verify
- Fresh profile and an old profile with pre-migration values both boot clean; migrated keys carry intent over.
- Settings UI has zero controls bound to deleted keys; settings search finds all new keys.
- Open settings.json in editor: invalid key/value gets a lint squiggle, valid keys autocomplete.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS15-2/3/5 (final key set known). Push → in-review. Context: [[spec-codemirror-editor]] §5.
