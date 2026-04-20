# Register MarkdownPanel as PanelDef

**Branch:** `m1/wsd-markdown-register`
**Card:** https://www.notion.so/344735a359b28153815cc2af9e26b285
**Phase:** M1 — The Pivot (WS-D: MarkdownPanel)

## Summary

Completes the MarkdownPanel's integration into the app shell by adding a View menu toggle with checked-icon state, building on the existing panel registry and Planning preset entries from WS-B.

- **View menu entry** — Added `view:markdown` action to the menu schema, command category registry, TopMenu action handlers, and checked-icon state logic so the Markdown Panel appears in the View dropdown with a checkmark when open.

## Files Changed

- `src/shared/menuSchema.ts` — Added `view:markdown` to `MenuActionId` union and `Markdown Panel` entry to the View menu section
- `src/shared/commands.ts` — Added `view:markdown` → `View` mapping in command category registry
- `src/renderer/src/components/TopMenu.vue` — Added action handler calling `toggleDockviewPanel('markdown')` and checked-icon state for the menu item

## Test Plan

- [ ] Open View menu and verify "Markdown Panel" appears as a toggle item
- [ ] Click "Markdown Panel" in View menu — verify the panel opens in the right slot
- [ ] Click again — verify the panel closes and the checkmark disappears
- [ ] Switch to Planning preset — verify Markdown Panel appears in the right slot alongside Timeline
- [ ] Confirm `panels.ts` has markdown entry with `defaultSlot: 'right'`
- [ ] Run `npm run typecheck` — verify zero errors
