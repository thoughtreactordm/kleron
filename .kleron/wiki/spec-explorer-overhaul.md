---
title: 'Spec: Explorer Overhaul'
created: '2026-10-14T16:31:49.553Z'
updated: '2026-10-14T16:31:49.553Z'
---
# Spec: Explorer Overhaul

> Bring the Explorer panel up to IDE parity. Rebuild it on a shared Nuxt UI `UTree` file tree (generalized from the Prose navigator), replace the broken AI Insights filter with a name filter plus ripgrep-backed Find in Files, and add root-level creation, drag and drop moves, OS drop-in, keyboard navigation and multi-select, staged delete with undo, and clipboard file ops.
>
> Workstream: **WS29**. Target: **0.27.x**, on an integration branch.

## Why

The Explorer has fallen behind both IDEs and Kleron's own Prose navigator:

- **Insights is broken by design.** `InsightsPopover.vue` pastes up to 20 KB of `git ls-files` output into a single Ollama `format: json` call and requires the model to return a `showOnly` array. Small local models routinely return other shapes, which throws `Invalid response: missing showOnly array` (`InsightsPopover.vue:171`). It can't be fixed into reliability.
- **Root-level create is hidden.** It exists only as a right-click on empty tree space (`FileTreeRoot.vue:285`), and nothing visible exposes it.
- **Uneven root headers.** The remove-folder `X` is omitted for the PM root and worktree roots (`FileTreeRoot.vue:42`). It's an `xs` UButton, taller than the text-only row, so those headers render shorter.
- **No drag and drop moves.** Nodes are `draggable`, but only for drag-to-chat (`CONTEXT_CARD_MIME`). There are no drop targets, and `fs:rename` is the only path-changing IPC.
- **Delete is permanent.** `fs:deleteFile` / `fs:deleteDir` call `rmSync`, with no trash and no undo.
- **No selection model.** There is no focused or selected state, no keyboard navigation, no multi-select and no virtualization.
- **No content search anywhere** in the main process.
- **Duplication.** The Explorer is a hand-rolled 784-line recursive `FileTreeNode.vue`, while WS27 already shipped a `UTree`-based tree (`ProseNavTree.vue`) with drop zones, inline edit, context menus and hover-expand. `ProseConfigService` also already has move (collision and case-only-rename handling) and `shell.trashItem`.

## Locked decisions

| # | Decision |
|---|---|
| D1 | **Drop Explorer Insights** entirely: `InsightsPopover.vue`, `stores/insights.ts`, the `showOnly`/`highlight` filtering in `FileTreeNode`, and the `insights` per-feature Ollama model override. The **InsightsPanel** (preview console/network/storage) and `insightsFeed.ts` are unrelated and stay. Verify `insightsFeed.ts` doesn't depend on `stores/insights.ts` before deleting. |
| D2 | **One shared file tree.** Generalize `ProseNavTree.vue` into a prose-neutral shared component (working name `FileNavTree`) with a neutral item type and drag MIME, an opt-in `multiple` selection, and opt-in reorder zones. Prose uses `before`/`after`/`into`; the Explorer uses `into` only, because it sorts alphabetically. Prose behaviour must stay identical. |
| D3 | **One shared file-ops service.** Lift `ProseConfigService`'s move/trash/collision core into a main-process file-ops service. Prose layers its `prose.json` bookkeeping and link rewriting on top. New IPC replaces the Explorer's `rmSync` path. All ops are bounded by `isRealPathWithinRoot`. |
| D4 | **Per-root hover toolbar.** Every root header gets the same hover cluster: New File, New Folder, Refresh, Collapse All, and `X` when removable. Non-removable roots reserve the slot, so every header has the same height. In single-folder mode (no root headers) the cluster lives in the panel header. |
| D5 | **Files \| Search tabs.** A `UTabs` strip at the top of the Explorer. **Files** holds the tree plus a name filter. **Search** holds Find in Files. |
| D6 | **Find in Files uses bundled ripgrep** (`@vscode/ripgrep`). Results stream as `--json` over IPC with per-window cancellation (newer search cancels older, the same pattern as Prose search). It searches every available workspace root, respects `.gitignore`, and works in non-git folders. Needs `asarUnpack` and per-platform binaries resolved through the WS22 platform layer. |
| D7 | **Replace in files is out of scope** for now and backlogged. |
| D8 | **Drag and drop:** move within a root (onto folders or the root header), multi-item, hover-expand, with a collision prompt. **Cross-root moves are blocked** with a toast. Drag-to-chat keeps working. **OS drop-in** copies external files into the target folder. No modifier-copy and no drag-out to the OS. |
| D9 | **Staged delete with undo.** Delete moves items into a Kleron holding dir under `userData` and shows an Undo toast. Items are flushed to the OS trash (`shell.trashItem`) when the toast expires or the app quits; Electron can't restore from trash, so Undo before then is a plain move back. Move and rename undo is the reverse move. |
| D10 | **Clipboard:** an in-app file clipboard for Cut/Copy/Paste. Copy/paste works across roots; **cut/paste across roots is blocked**, matching D8. Plus Copy Path, Copy Relative Path and Reveal in File Manager (`shell.showItemInFolder`). |
| D11 | **Selection and keyboard** come from UTree/Reka. Arrows navigate, Left/Right collapse and expand, Enter opens (pinned), Space previews, F2 renames, Delete runs D9, Ctrl/Shift multi-select. Shortcuts apply only while the Explorer has focus. |
| D12 | Move, rename and delete **rebase open editor tabs** (code store) and expanded state to the new paths. Delete closes the tabs; undo doesn't reopen them. |

## Layout

```
┌ [ Files ] [ Search ] ─── [⊕][👁] ┐   ⊕ add folder · 👁 ignored files
│ 🔍 filter names…                 │   (Files tab)
├──────────────────────────────────┤
│ ▾ KLERON  ⎇ main     [+][📁][↻][⊟][×]│  hover cluster; × slot reserved
│   ▸ src                          │
│ ▾ KLERON-SITE ⎇ main [+][📁][↻][⊟][×]│
└──────────────────────────────────┘

┌ [ Files ] [ Search ] ────────────┐   (Search tab)
│ 🔍 find…          [Aa][ab][.*]   │   case · whole word · regex
│ include: src/**                  │
│ exclude: **/*.test.ts            │
├──────────────────────────────────┤
│ 12 results in 4 files            │
│ ▾ src/stores/chat.ts          3  │   click → EditorPanel at line
│     42  export function useChat… │
└──────────────────────────────────┘
```

Single-root mode keeps today's flat tree (no root header), and the hover cluster moves into the panel header.

## Name filter (Files tab)

- Matches against the full file list per root (`fs:listAllFiles`), not just loaded directories. Shows matching paths with their ancestors force-expanded, and highlights the match.
- Fuzzy-ish substring match on the relative path. Esc clears it and restores the previous expanded state.

## Governance

- Every card ships its palette entries, shortcuts, settings keys (in `src/shared/settings/schema.ts` plus the Explorer section of the settings tab) and `tier` metadata, per standing policy.
- Explorer is in Lite, so the new Explorer features are **lite**. Candidate settings: `explorer.search.maxResults`, `explorer.deleteUndoSeconds`, `explorer.confirmDelete` (default false, since undo exists).
- Palette and shortcuts: `explorer:new-file`, `explorer:new-folder`, `explorer:collapse-all`, `explorer:refresh`, `explorer:find-in-files` (Ctrl+Shift+F, prefilled from the editor selection), `explorer:reveal-active`. Remove `insights.toggle` (Ctrl+Shift+I) only if it belongs to the Explorer Insights popover and not the InsightsPanel. Check `commands.ts:1177` first.
- Errors go through `notifyError`, with actions where one exists (Retry, Reveal).
- Run `npm run lint && npm run typecheck` before each card goes to review.

## Out of scope / backlog

- Replace in files (D7).
- Cross-root moves (D8, D10).
- Drag out to the OS, and modifier-drag copy.
- Auto-reveal of the active editor file, and virtualization. UTree's `virtualize` disables nesting, so it's a later spike.

## Cards

| Card | Title | Depends on |
|---|---|---|
| WS29-1 | Remove Explorer Insights | — |
| WS29-2 | Shared file-ops service + IPC (move, copy, staged delete) | — |
| WS29-3 | Generalize ProseNavTree into a shared file tree | — |
| WS29-4 | ripgrep search service | — |
| WS29-5 | Rebuild the Explorer on the shared tree (parity) | 1, 3 |
| WS29-6 | Uniform root headers + root hover toolbar | 5 |
| WS29-7 | Selection, keyboard nav, multi-select | 5 |
| WS29-8 | Drag and drop move | 2, 7 |
| WS29-9 | Staged delete + undo toasts | 2, 7 |
| WS29-10 | File clipboard + copy path + reveal | 2, 7 |
| WS29-11 | OS drop-in (copy external files) | 2, 5, 8 |
| WS29-12 | Files \| Search tabs, name filter, Find in Files UI | 4, 5 |
| WS29-13 (backlog) | Replace in files | 12 |

**Parallel lanes:** 1, 2, 3 and 4 are independent. 2 touches `ProseConfigService` and `filesystemHandlers.ts` plus the preload. 4 adds a new IPC file plus the preload, so serialize the preload edits or land 2 first. After 5, cards 6 and 7 can run in parallel. 8, 9, 10 and 11 all add context-menu items, shortcuts or drop handlers in the same Explorer component, so serialize them.
