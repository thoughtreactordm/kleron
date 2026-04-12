# Add settings keys + Settings.vue wiring for diff modal + live edit

**Branch:** `phasex/wsd-settings-wiring`
**Card:** https://www.notion.so/33c735a359b28101b140e4f30d4b9254
**Phase:** Phase X — Builder Mode (WS-D: Live Edit Engine & Diff Gate)

## Summary

Adds the three missing `builder.liveEdit.*` settings keys to the centralized settings schema and wires them into the Settings UI, completing the settings surface for the diff modal and live edit engine.

- **`builder.liveEdit.autoRevertOnHmrFailure`** — Boolean toggle (default `false`) controlling whether applied file changes are automatically reverted when HMR reports a compile failure. Wired as a `USwitch` in the Builder settings section.
- **`builder.liveEdit.hmrWaitTimeoutMs`** — Numeric setting (default `2000`, range 500–30000) for how long to wait for HMR confirmation before treating an edit as timed-out. Wired as a `UInput` number field with 500ms step increments.
- **`builder.liveEdit.defaultCapabilityTier`** — String enum setting (default `'styles'`) for the default blast-radius tier on new element selections. Excludes `architecture` (deferred to Phase X+1). Wired as a `USelect` dropdown with human-readable tier labels.

The pre-existing `builder.diffModal.position` and `builder.maxConcurrentPreviews` settings were already in place from the DiffModal card.

## Files Changed

- `src/shared/settings/schema.ts` — Added three new keys to `SettingsSchema` interface (types), `SETTINGS_DEFAULTS` (defaults), and the validation entries array (with min/max/enum constraints)
- `src/renderer/src/views/Settings.vue` — Added computed getter/setters, capability tier items array, and three new `UFormField` controls (select, number input, switch) in the Builder section template

## Test Plan

- [ ] Open Settings → Builder section and verify the three new controls appear: Default Capability Tier (select), HMR Wait Timeout (number input), Auto-Revert on HMR Failure (switch)
- [ ] Change each setting and restart the app — verify all three values persist across restart
- [ ] Verify `builder.diffModal.position` reset button still works correctly
- [ ] Verify the capability tier dropdown shows five options (Copy, Styles, Markup, Data, Logic) — `architecture` should not appear
- [ ] Verify the HMR timeout input enforces min 500 / max 30000 bounds
