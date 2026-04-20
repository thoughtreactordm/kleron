# Generalize spec store for multi-file tracking

**Branch:** `m1/wsd-markdown-store`
**Card:** https://www.notion.so/344735a359b281dc90e9cc3b8e1ce208
**Phase:** M1 — The Pivot (WS-D: MarkdownPanel)

## Summary

Generalizes the spec-specific store and composables into markdown-generic modules so the MarkdownPanel can track any markdown file, not just specs.

- **`MarkdownDoc` type** — Renamed from `SpecDoc` to decouple from spec-specific naming. A `SpecDoc` type alias is preserved for backward compatibility during migration.
- **`useMarkdownStore`** — New store (`stores/markdown.ts`) replacing the spec store. Same multi-tab architecture (`tabs`, `activeTabId`, `activeTab`, `openTab`, `closeTab`, `updateContent`, `markSaved`) plus two new helpers: `hasDirtyTabs` computed and `findByPath()` for filepath-based lookups. The old `useSpecStore` re-exports from this module.
- **`useMarkdownFiles`** — New composable (`composables/useMarkdownFiles.ts`) replacing `useSpecFiles`. Key behavioral change: new unsaved documents default to `docs/` instead of `docs/specs/`, and the generated filename prefix changed from `spec-` to `doc-`. The old `useSpecFiles` re-exports from this module.
- **Consumer migration** — All six direct consumers (MarkdownPanel, Spec.vue, SpecToolbar, FileExplorer, CommandPalette, useKickoff) updated to import from the new modules. `useMarkdownPanel` updated to use `useMarkdownFiles`.

## Files Changed

- `src/renderer/src/types/spec.ts` — Renamed `SpecDoc` → `MarkdownDoc`; added deprecated `SpecDoc` alias
- `src/renderer/src/stores/markdown.ts` — New file: generalized markdown store with multi-file tab tracking
- `src/renderer/src/stores/spec.ts` — Replaced with re-export shim for backward compatibility
- `src/renderer/src/composables/useMarkdownFiles.ts` — New file: generalized file I/O composable for markdown documents
- `src/renderer/src/composables/useSpecFiles.ts` — Replaced with re-export shim for backward compatibility
- `src/renderer/src/composables/useMarkdownPanel.ts` — Updated import from `useSpecFiles` → `useMarkdownFiles`
- `src/renderer/src/composables/useKickoff.ts` — Updated imports: `SpecDoc` → `MarkdownDoc`, `useSpecFiles` → `useMarkdownFiles`
- `src/renderer/src/components/panels/MarkdownPanel.vue` — Updated import from `useSpecStore` → `useMarkdownStore`
- `src/renderer/src/components/SpecToolbar.vue` — Updated imports to use new markdown modules
- `src/renderer/src/components/FileExplorer.vue` — Updated import from `useSpecStore` → `useMarkdownStore`
- `src/renderer/src/components/CommandPalette.vue` — Updated import from `useSpecStore` → `useMarkdownStore`
- `src/renderer/src/views/Spec.vue` — Updated import from `useSpecStore` → `useMarkdownStore`

## Test Plan

- [ ] Open a markdown file from the file explorer — verify it appears as a tab in MarkdownPanel
- [ ] Open a second markdown file — verify both tabs are present with independent content
- [ ] Edit one file — verify only that tab shows the dirty indicator, the other remains clean
- [ ] Switch between tabs — verify content switches correctly
- [ ] Close a clean tab — verify it is removed without prompting
- [ ] Close a dirty tab — verify the unsaved changes confirmation modal appears
- [ ] Confirm close on a dirty tab — verify the tab is removed
- [ ] Cancel close on a dirty tab — verify the tab remains open
