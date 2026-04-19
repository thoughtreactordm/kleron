# Wire ChatPanel as non-closeable center panel

**Branch:** `m1/wsc-chat-fixed-center`
**Card:** https://www.notion.so/344735a359b281bdb0e5e6bb042068a3
**Phase:** M1 — The Pivot (WS-C: Chat Promotion)

## Summary

Hardens the chat panel's center-slot enforcement with state-restore locking, overlay-based drop filtering, and a removal safety net.

- **lockChatGroup after state restore** — `lockChatGroup()` is now called after `fromJSON()` in PanelHost's `onReady`, ensuring restored layouts get the hidden header. Previously it only ran during `buildDefaultLayout`.
- **Split-friendly drop filtering** — Replaced the blanket `'no-drop-target'` group lock with `onWillShowOverlay` filtering. Drops with `kind !== 'edge'` (tab, header_space, content) into chat's group are prevented, while edge drops (splits above/below) are allowed. This addresses user feedback about wanting to split panels around chat.
- **Removal safety net** — `onDidRemovePanel` re-adds ChatPanel if it's ever removed programmatically, then re-locks the group header.

## Files Changed

- `src/renderer/src/components/layout/PanelHost.vue` — Added local `lockChatGroup`, `onWillShowOverlay` filter, `onDidRemovePanel` safety net, `lockChatGroup` call after `fromJSON`
- `src/renderer/src/stores/layout.ts` — Removed `'no-drop-target'` from `lockChatGroup` (now handled by overlay filter in PanelHost)

## Test Plan

- [ ] Open a project — verify chat renders in center with no tab bar visible
- [ ] Try dragging chat panel — verify drag is prevented
- [ ] Drag another panel toward chat's edges — verify split above/below is allowed
- [ ] Drag another panel onto chat's center/tab area — verify drop is blocked
- [ ] Switch all 4 presets — verify chat stays in center across each
- [ ] Close and reopen the app — verify restored layout still has hidden chat header
- [ ] Open DevTools, run `dockviewApi.value.removePanel(dockviewApi.value.getPanel('chat'))` — verify chat is re-added automatically
