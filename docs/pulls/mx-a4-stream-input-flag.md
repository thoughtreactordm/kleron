# A4: Settings flag chat.claudeStreamInput

**Branch:** `mx/a4-stream-input-flag`
**Card:** https://www.notion.so/361735a359b281f58c8fce1e987f9eaf
**Phase:** A: Foundation (MX CLI Transport)

## Summary

Adds `chat.claudeStreamInput` and `chat.claudeSessionIdleTimeoutMinutes` to the settings schema and surfaces both in the Chat settings UI, establishing the foundational flags needed for the MX streaming transport before any behavioral branching is wired.

- **`chat.claudeStreamInput` schema entry** — Boolean flag (default `false`) added to the settings interface, default values map, and metadata registry with group `chat`. Intentionally defaulted off until the billing premise (P0) is confirmed; will flip to `true` at cutover.
- **`chat.claudeSessionIdleTimeoutMinutes` schema entry** — Number setting (default `30`, min `1`, max `480`) added alongside `claudeStreamInput` to support session lifecycle control once streaming is active.
- **Settings UI wiring** — Both settings surfaced in `SettingsChat.vue` with computed getter/setter pairs via `useSettingsStore`. `claudeStreamInput` renders as a `USwitch` with an experimental caveat in its description; `claudeSessionIdleTimeoutMinutes` renders as a `UInput[type=number]` with the 1–480 range enforced.

## Files Changed

- `src/shared/settings/schema.ts` — added `claudeStreamInput` and `claudeSessionIdleTimeoutMinutes` to `ChatSettings` interface, `defaultSettings`, and `settingsMetadata`
- `src/renderer/src/components/settings/SettingsChat.vue` — added computed getters/setters and template controls for both new settings

## Test Plan

- [ ] Open Settings → Chat — verify `Claude Stream Input` toggle is present and defaults to off
- [ ] Toggle `Claude Stream Input` on — verify the setting persists across app restart
- [ ] Open Settings → Chat — verify `Claude Session Idle Timeout` number input is present and defaults to `30`
- [ ] Change `Claude Session Idle Timeout` to a value in range (e.g. `60`) — verify it persists across app restart
- [ ] Attempt to set `Claude Session Idle Timeout` below `1` or above `480` — verify input enforces the range
- [ ] Confirm all existing Chat settings remain unaffected
- [ ] Confirm Settings UI renders without console errors
