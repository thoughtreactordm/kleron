# Chat density modes (global setting)

**Branch:** `0.9/chat-density-modes`
**Card:** `01KV8HKFD41H4BJ9MBA26VW99Z` — Chat density modes (global setting)
**Phase:** 0.9 / WS10 — Chat UX polish

## Summary

Adds a global `chat.densityMode` setting with four transcript densities, a Settings → Chat control, and a command-palette cycle action.

- **Default / Cozy** — current spacing; thinking/tool rounds stay expanded.
- **Spacious** — airy message/tool spacing with large reply top margins after thinking/tool rounds; finished rounds auto-collapse.
- **Compact** — tighter spacing; finished rounds auto-collapse.
- **Quiet** — tight spacing; thinking and tool activity suppressed (messages + rich UI only).

## Files Changed

- `src/shared/settings/types.ts`, `defaults.ts`, `metadata.ts`, `index.ts` — `chat.densityMode` + `ChatDensityMode` type.
- `src/renderer/src/components/settings/SettingsChat.vue` — USelect + per-mode description.
- `src/renderer/src/composables/useSettingsSearch.ts` — settings search entry.
- `src/renderer/src/components/panels/chat/Chat.vue` — density computed getters driving `UChatMessages` spacing/`compact`.
- `src/renderer/src/components/chat/MessageParts.vue` — auto-collapse rounds when density ≠ `default`; hide rounds in Quiet.
- `src/renderer/src/components/chat/RoundPart.vue` — hide thinking / tool-use / tool-result when Quiet.
- `src/shared/commands.ts`, `src/renderer/src/composables/useAgentCommands.ts` — `chat:cycle-density` palette command.

## Acceptance Criteria

- **Four modes behave per spec:** Met via Chat spacing + MessageParts collapse + RoundPart quiet suppression.
- **Settings dropdown surfaces the key:** Met in SettingsChat.
- **Palette cycle works:** Met via `chat:cycle-density` with toast feedback.
- **Lint + typecheck:** Met (`npm run lint` / `npm run typecheck`).

## Test Plan

- [x] `npm run lint` — zero errors; six existing `vue/no-v-html` warnings remain
- [x] `npm run typecheck` — Node and renderer typechecks pass
- [ ] Manual: Settings → Chat → Chat Density cycles Default / Spacious / Compact / Quiet and updates transcript spacing/collapse
- [ ] Manual: Command palette → “Chat: Cycle Density Mode” advances modes with a toast
- [ ] Manual: Quiet hides thinking + tool rows; plan/diff/choice cards still render
