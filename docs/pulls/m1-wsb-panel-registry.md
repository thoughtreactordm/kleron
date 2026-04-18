# Create PanelDef interface and panel registry

**Branch:** `m1/wsb-panel-registry`
**Card:** https://www.notion.so/344735a359b281c79b6dd7c35476fab0
**Phase:** M1 — The Pivot (WS-B: Panel Foundation)

## Summary

Establishes the foundational `PanelDef` type system for the M1 panel architecture, registering all six panels with stub components as placeholders for later WS-B implementation steps.

- **`PanelDef` interface** — `src/shared/panels.ts` exports the `PanelDef` interface (id, title, icon, component, defaultSlot, singleton, closeable) and the `PanelSlot` union type (`'left' | 'right' | 'bottom' | 'center'`). Lives in shared for type reuse across the renderer; kept to interface-only to remain safe for the node tsconfig, which includes `src/shared/**` but has no Vue SFC declarations.
- **Panel registry** — `src/renderer/src/panelRegistry.ts` exports `PANEL_REGISTRY: PanelDef[]` with all six registered panels (Chat, Terminal, Timeline, Explorer, Git, Markdown) and their default slot assignments, icons, and singleton/closeable flags. ChatPanel is marked `singleton: true, closeable: false` per architecture spec.
- **Stub panel components** — Six minimal placeholder Vue components in `src/renderer/src/components/panels/` give the registry valid component references. Each will be replaced with a real implementation in subsequent WS-B steps.

## Files Changed

- `src/shared/panels.ts` — New file: `PanelDef` interface and `PanelSlot` type
- `src/renderer/src/panelRegistry.ts` — New file: `PANEL_REGISTRY` with all 6 panel definitions
- `src/renderer/src/components/panels/ChatPanel.vue` — New stub component placeholder
- `src/renderer/src/components/panels/TerminalPanel.vue` — New stub component placeholder
- `src/renderer/src/components/panels/TimelinePanel.vue` — New stub component placeholder
- `src/renderer/src/components/panels/FileExplorerPanel.vue` — New stub component placeholder
- `src/renderer/src/components/panels/GitPanel.vue` — New stub component placeholder
- `src/renderer/src/components/panels/MarkdownPanel.vue` — New stub component placeholder

## Test Plan

- [ ] Confirm `PanelDef` interface is importable from `@shared/panels` in a renderer file
- [ ] Confirm `PANEL_REGISTRY` from `src/renderer/src/panelRegistry.ts` contains exactly 6 entries: chat, terminal, timeline, explorer, git, markdown
- [ ] Confirm `chat` entry has `singleton: true` and `closeable: false`
- [ ] Confirm `defaultSlot` values match architecture spec: chat → center, terminal → bottom, explorer → left, timeline/git/markdown → right
- [ ] Run `npm run typecheck` — both node and web checks must pass with no errors
- [ ] Run `npm run build` — must complete without errors
