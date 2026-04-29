# Add new settings and reconcile drift-feature settings

**Branch:** `m25/wsc-new-settings`
**Card:** https://www.notion.so/34c735a359b2813cb34ff13251bf365e
**Phase:** M2.5 QoL Polish — WS-C: Settings Panel

## Summary

Add new settings keys for context cards, preview auto-start, and per-panel default visibility, wire them into UI components, and reconcile drift-feature settings (thinking blocks, GIPHY key, Pi models) while removing the dead Builder section.

- **Remove Builder section and MCP nav entry** — Deleted `SettingsBuilder.vue` and removed both the Builder and MCP entries from `SettingsPanel.vue` navigation, section rendering, and search metadata. Builder mode was removed in the pivot.
- **Clean up `builder.maxConcurrentPreviews`** — Removed the orphaned setting from schema interface, defaults, metadata, search index, and `SettingsPreview.vue`. Hardcoded `PreviewSessionManager.ts` cap to 1 since only one preview is allowed.
- **Add `chat.showThinkingBlocks` toggle** — Added schema key, defaults, metadata, and search entry. Already wired in `SettingsChat.vue`.
- **Add Context Cards settings** — New group with `contextCards.maxPinned` (number, default 5), `contextCards.autoDismissOnSend` (boolean, default true), `contextCards.defaultPreviewExpanded` (boolean, default false). Created `SettingsContextCards.vue` with full UI and registered in `SettingsPanel.vue`.
- **Add `preview.autoStartOnProjectOpen`** — Boolean toggle (default false) wired in `SettingsPreview.vue`.
- **Add Panel Default Visibility** — Seven boolean settings under `panels.defaultVisible.*` (explorer, terminal, timeline, git, editor, markdown, preview) controlling which panels open on launch with no saved layout. Wired in `SettingsLayout.vue` with toggle switches.
- **Drift verification** — Confirmed `pi.models` is fully managed in `SettingsPiAgent.vue`, `chat.giphyApiKey` is exposed in `SettingsChat.vue`, `chat.showThinkingBlocks` is togglable in `SettingsChat.vue`.

## Files Changed

- `src/main/builder/PreviewSessionManager.ts` — Hardcoded max concurrent previews to 1, removed settings dependency
- `src/renderer/src/components/panels/SettingsPanel.vue` — Removed Builder/MCP nav and sections, added Context Cards section with import and rendering
- `src/renderer/src/components/settings/SettingsBuilder.vue` — Deleted (Builder section removed)
- `src/renderer/src/components/settings/SettingsChat.vue` — Verified thinking blocks and GIPHY key controls present
- `src/renderer/src/components/settings/SettingsContextCards.vue` — New component with maxPinned, autoDismissOnSend, defaultPreviewExpanded controls
- `src/renderer/src/components/settings/SettingsLayout.vue` — Added Panel Default Visibility section with 7 toggle switches
- `src/renderer/src/components/settings/SettingsPreview.vue` — Added autoStartOnProjectOpen toggle, removed stale maxConcurrentPreviews computed
- `src/renderer/src/composables/useSettingsSearch.ts` — Added search entries for all new settings, removed Builder/insights entries, added section labels for contextCards and panels groups
- `src/shared/settings/schema.ts` — Added all new setting keys to interface, defaults, and metadata; removed builder.maxConcurrentPreviews

## Test Plan

- [ ] All new settings keys exist in schema.ts with proper types, defaults, and descriptions
- [ ] All new settings are wired in their section components with computed getter/setter
- [ ] Open Settings → Context Cards: verify maxPinned (number input), autoDismissOnSend (toggle), defaultPreviewExpanded (toggle) render and persist changes
- [ ] Open Settings → Preview: verify auto-start toggle renders and persists
- [ ] Open Settings → Agents: verify Pi models section has add/remove/toggle controls
- [ ] Open Settings → Chat: verify GIPHY API key input and thinking blocks toggle are present
- [ ] Open Settings → Layout: verify Panel Default Visibility section shows 7 panel toggles that persist
- [ ] Confirm Builder and MCP sections are no longer visible in settings navigation
- [ ] Search for "context cards" in settings search — verify results appear
- [ ] All new settings have sensible defaults (maxPinned=5, autoDismiss=true, preview expanded=false, autoStart=false, explorer/terminal=true, rest=false)
