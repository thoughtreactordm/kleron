# /audit-settings

Audit the settings pipeline for completeness — every setting must exist in three places: schema definition, Settings.vue computed property, and Settings.vue template control. Optionally scaffold a new setting end-to-end.

## Usage

```
/audit-settings              # Audit all existing settings for gaps
/audit-settings add <key>    # Scaffold a new setting interactively
```

## Audit Mode (no arguments)

### Steps

1. **Read the schema** — Read `src/shared/settings/schema.ts` and extract:
   - Every key from the `SettingsSchema` interface (the flat dot-notation keys like `'editor.fontSize'`)
   - Every key from `SETTINGS_DEFAULTS`
   - Every key from `SETTINGS_METADATA`

   Verify all three lists are identical. Flag any key that exists in one but not the others.

2. **Read Settings.vue** — Read `src/renderer/src/views/Settings.vue` and extract:
   - Every `computed()` getter/setter that calls `settingsStore.get('some.key')` — extract the key string
   - Every template control bound to one of those computed refs (look for `v-model="refName"` or `:model-value="refName"`)

3. **Cross-reference** — For each key in the schema:

   | Check                 | What to verify                                                                                      |
   | --------------------- | --------------------------------------------------------------------------------------------------- |
   | **Schema interface**  | Key exists in `SettingsSchema` interface with correct type                                          |
   | **Default value**     | Key exists in `SETTINGS_DEFAULTS` with a value matching the type                                    |
   | **Metadata entry**    | Key exists in `SETTINGS_METADATA` with correct `valueType`, `group`, `description`, and constraints |
   | **Computed property** | A `computed()` in Settings.vue reads/writes this key via the store                                  |
   | **Template control**  | A form control in the template is bound to that computed ref                                        |

4. **Report** — Present findings as a table:

   ```
   Key                          Schema  Default  Meta  Computed  Template  Issue
   ──────────────────────────────────────────────────────────────────────────────
   editor.fontSize              ✓       ✓        ✓     ✓         ✓         —
   appearance.oledMode          ✓       ✓        ✓     ✓         ✓         —
   myFeature.newSetting         ✓       ✓        ✗     ✗         ✗         Missing metadata + UI
   ```

5. **Offer to fix** — For each gap, offer to scaffold the missing pieces.

## Add Mode (`/audit-settings add <key>`)

Interactively scaffold a new setting. If the key argument is provided, use it. Otherwise ask.

### Steps

1. **Gather details** — Ask the user for:
   - **Key** (dot-notation, e.g. `'terminal.scrollback'`) — use argument if provided
   - **Type** (`boolean`, `string`, `number`, `string[]`, `record`)
   - **Default value**
   - **Description** (one line for UI display)
   - **Group** (which section in Settings.vue: `startup`, `general`, `editor`, `appearance`, `explorer`, `terminal`, `git`, `ollama`)
   - **Constraints** (optional): `min`/`max` for numbers, `enum` array for strings

2. **Add to schema** — Edit `src/shared/settings/schema.ts`:
   - Add the key + type to the `SettingsSchema` interface, in the section matching its group
   - Add the key + default to `SETTINGS_DEFAULTS`, in the same position
   - Add a `SettingMetadata` entry to `SETTINGS_METADATA` with all gathered fields

3. **Add computed property** — Edit `src/renderer/src/views/Settings.vue` `<script setup>`:

   ```typescript
   const mySettingRef = computed({
     get: () => settingsStore.get('group.myKey'),
     set: (v: TheType) => settingsStore.set('group.myKey', v)
   })
   ```

   Place it near other computed properties for the same group.

4. **Add template control** — Edit `src/renderer/src/views/Settings.vue` `<template>`:
   - For `boolean`: `<UFormField label="..." description="..."><USwitch v-model="mySettingRef" /></UFormField>`
   - For `number`: `<UFormField label="..." description="..."><UInput v-model.number="mySettingRef" type="number" :min="..." :max="..." /></UFormField>`
   - For `string` with enum: `<UFormField label="..." description="..."><USelect v-model="mySettingRef" :items="ITEMS_CONST" value-key="value" /></UFormField>`
   - For `string` freeform: `<UFormField label="..." description="..."><UInput v-model="mySettingRef" /></UFormField>`

   Place the control in the template section matching the group.

5. **Verify** — Run `npm run typecheck` to confirm the new setting compiles cleanly.

6. **Report** — Show the user what was added and where, with file paths and line numbers.

## Notes

- The three-place rule is a hard project convention: schema alone does NOT surface in the UI
- `SETTINGS_METADATA` drives validation in `SettingsService.ts` — missing metadata means no validation
- Settings.vue organizes controls into collapsible sections by group name
- The Pinia store (`src/renderer/src/stores/settings.ts`) does NOT need modification — it's generic over all keys
- IPC handlers (`src/main/ipc/settingsHandlers.ts`) do NOT need modification — they're generic
- Always verify Nuxt UI component APIs (USwitch, UInput, USelect, UFormField) via the `mcp__nuxt-ui-remote` MCP server before writing template markup
