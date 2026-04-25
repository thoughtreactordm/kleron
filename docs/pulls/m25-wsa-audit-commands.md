# Audit command registry and remove dead commands

**Branch:** `m25/wsa-audit-commands`
**Card:** https://www.notion.so/34c735a359b2812cb678e64d5da67fe7
**Phase:** M2.5 QoL Polish | WS-A: Command Palette

## Summary

Audit the full command palette registry, remove dead route-navigation commands, and document drift feature coverage gaps.

- **Dead command removal** — `go:back` and `go:forward` are route-history navigation commands that became dead stubs when the panel-based pivot removed the router-driven navigation model. Removed from the command registry, menu schema, and the TopMenu handler that dispatched them.
- **Registry audit** — All 21 commands were reviewed for references to deleted features (code view, review view, builder WYSIWYG pipeline). None were found — the pivot cleanup never added palette entries for those routes, so the registry was otherwise clean.
- **Drift coverage note** — Three features that crept in since M2 (Pi agent, GIF picker, thinking blocks) have settings and store toggles but zero command palette entries. Documented but not fixed per task scope.

## Files Changed

- `src/shared/commands.ts` — Removed `go:back` and `go:forward` command definitions
- `src/shared/menuSchema.ts` — Removed `go:back` and `go:forward` from the Go menu schema
- `src/renderer/src/components/TopMenu.vue` — Removed handler cases for `go:back` and `go:forward`

## Test Plan

- [ ] Open command palette — verify `go:back` and `go:forward` no longer appear
- [ ] Open the Go menu — verify Back and Forward items are gone
- [ ] Remaining 19 commands all appear correctly in the palette with correct labels and actions
- [ ] All commands execute without referencing non-existent stores, views, or routes
- [ ] App compiles cleanly with no TypeScript errors
