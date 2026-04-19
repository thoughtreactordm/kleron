# Extract Chat.vue into ChatPanel with PanelDef registration

**Branch:** `m1/wsc-chat-panel`
**Card:** https://www.notion.so/344735a359b28174bf29f96ac188223d
**Phase:** M1 — The Pivot (WS-C: Chat Promotion)

## Summary

Promotes Chat.vue from a routed view to an always-visible dockview panel, and fixes a pre-existing bug that prevented multiple-choice prompt rendering.

- **ChatPanel wrapper** — Replaced the stub `ChatPanel.vue` with a real panel wrapper that renders `Chat.vue` inside `DockviewProviders`, following the same pattern as all other panel wrappers (ConfigProvider + TooltipProvider for Nuxt UI context).
- **PanelHost registration** — Swapped `PanelPlaceholder` for the real `ChatPanel` in PanelHost's dockview component map, so chat renders live in the center slot instead of showing a placeholder icon.
- **MCQ routing fix** — The `activeTerminalId` gate in `stdoutParser.ts` prevented `agent:complete` events from reaching `completeAgentMessage` when a new terminal became active before the previous one finished. Completion and error events now bypass the active-terminal check so `injectMCQPart` always runs.

## Files Changed

- `src/renderer/src/components/panels/ChatPanel.vue` — Replaced stub with real wrapper around Chat.vue using DockviewProviders
- `src/renderer/src/components/layout/PanelHost.vue` — Changed chatPanel registration from PanelPlaceholder to ChatPanel
- `src/renderer/src/utils/stdoutParser.ts` — Completion/error events now always routed to chat store regardless of activeTerminalId

## Test Plan

- [ ] Open a project — verify chat renders in the center dockview slot with message thread, input area, and agent selector
- [ ] Type a message and submit — verify it appears in the thread and triggers agent response
- [ ] Switch layout presets (Planning → Building → Debugging → Review) — verify chat remains visible in center across all presets
- [ ] Verify chat has no Vue Router imports or route-dependent lifecycle
- [ ] Open DevTools console — verify no errors on layout preset switches
- [ ] Trigger an agent interaction that produces a multiple-choice prompt — verify the MCQ UI renders with selectable options
