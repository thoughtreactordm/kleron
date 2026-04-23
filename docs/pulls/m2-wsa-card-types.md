# Define ContextCard interface in src/shared/contextCards.ts

**Branch:** `m2/wsa-card-types`
**Card:** https://www.notion.so/344735a359b28124b63deaa7dc9f0e1f
**Phase:** M2 — Context-Aware / WS-A: Context Card System

## Summary

Foundational data model for the M2 context card system — defines the shared TypeScript types that all card producers and consumers will use.

- **ContextCardType union** — All 9 card types (`file`, `code-selection`, `terminal-output`, `timeline-event`, `element-selection`, `insight`, `git-diff`, `kanban-card`, `widget-output`) as a string literal union, covering panel-native types plus post-M1 additions (`code-selection` from EditorPanel, `widget-output` from widget bridge).
- **ContextCardSource interface** — Typed source shape with `panelId` (originating panel) and `metadata` (extensible `Record<string, unknown>` for per-type data like file paths, line ranges, widget IDs).
- **ContextCard interface** — Full card shape with `id`, `type`, `title`, `summary`, `content`, optional `preview`, `source`, `pinned`, and `createdAt`. Uses `unknown` for `content` to support future M3 kanban-card elevation without breaking changes.

## Files Changed

- `src/shared/contextCards.ts` — New file; exports `ContextCardType`, `ContextCardSource`, and `ContextCard`

## Test Plan

- [ ] Verify `ContextCard` interface is exported with all fields (`id`, `type`, `title`, `summary`, `content`, `preview?`, `source`, `pinned`, `createdAt`)
- [ ] Verify all 9 card types are defined in `ContextCardType` union
- [ ] Verify `source` shape is typed with `panelId: string` and `metadata: Record<string, unknown>`
- [ ] Run `npm run typecheck` — compiles cleanly with no errors in `contextCards.ts`
- [ ] Confirm `content: unknown` supports future M3 kanban-card elevation (flexible payload)
