---
title: 'Spec: Wiki absorbs Prose'
created: '2026-11-20T14:12:16.308Z'
updated: '2026-11-20T14:12:16.308Z'
---
# Spec: Wiki absorbs Prose

**Status:** draft, 2026-11-20. Workstream **WS36**. Proposed target: **0.29.0**, after 0.28.0 ships. This is not confirmed.
**Source:** a Prose/Wiki inventory, followed by the owner's answers to three open questions (D1 to D3 below).

## Summary

Prose is a good document browser attached to a niche editor. Wiki is a good document model with almost no navigation. This workstream moves Prose's navigator, search, file actions, properties, editing aids and WYSIWYG editor into the Wiki panel. Then it deletes the Prose panel.

## Why

The Wiki panel has these gaps today:

- **No browsing.** It shows one doc per tab. The only lists are the empty state (8 docs) and the palette's `?` prefix. Folders under `.kleron/wiki` exist on disk, but nothing in the UI shows or creates them.
- **No rename, move or delete.** `wiki:delete` is wired in main and preload, but nothing in the renderer calls it.
- **Weak search.** `WikiSearchPopover` has no match highlighting, and Ctrl-click doesn't open a new tab. The placeholder promises board cards, but the search only returns docs.
- **Bare editing.** It is raw CodeMirror with manual save, no autosave and no outline.
- **Untyped properties.** Wiki understands only `title`, `created` and `updated`. Tags and status show as plain key/value text.
- **Few entry points.** There is no View-menu entry, and the only shortcuts are Alt+←/→.

Prose already solves most of these, but in a separate panel that can't follow wikilinks.

## Locked decisions

| # | Area | Decision |
|---|---|---|
| D1 | Scope | **The vault is the linked world.** Wiki's tree is `.kleron/wiki`. The navigator also has a **Pinned** section for folders outside the vault, which carries over Prose pins. Pinned docs open and edit in the Wiki panel but are **non-linked**: no `[[wikilink]]` resolution, no backlinks, no presence in the wiki index or `kleron_wiki_*` tools. |
| D2 | Editor | **Bring Prose's WYSIWYG (TipTap) editor over and teach it wikilinks.** It gets its own card because it is a large merge and refactor. Until it lands, Wiki keeps its CodeMirror editor. Phase 2 aids (autosave, images, AI, outline) target CodeMirror first and must not be tied to it, so they carry over. |
| D3 | Rename | **Renaming changes only the title.** The filename (`name`) stays immutable (`shared/wiki.ts`). To make that enough, **navigation works by title**: the tree, tabs, recents, search and completion show titles, and `[[Title]]` resolves to a wiki doc through a new `wiki-title` tier. A filename rename that rewrites links is out of scope. |
| D4 | Storage | Navigator state (favorites, manual order, pins) moves to `.kleron/wiki.json`. It reuses the `shared/prose.ts` config shape and parser, with the vault as an implicit root. `.kleron/prose.json` is migrated once and then removed. Wiki recents leave localStorage for the same store or the existing recents mechanism (one store, not two). *Proposed.* |
| D5 | Reuse | The tree is built on the shared `FileTreeRoot.vue`, and `fileOps` and `ProseConfigService` file operations come from WS29. No new tree component or file-ops service. *Proposed.* |
| D6 | Opening `.md` files | After Prose is gone, `.md` files inside the vault or a Wiki pin open in Wiki. Every other `.md` file opens in the Editor. *Proposed.* |
| D7 | Promote | The Promote modal goes. Its image-moving logic returns as **Move to Wiki** in the Explorer's right-click menu (and in the Pinned section's menu). *Proposed.* |

## Title navigation (D3 detail)

- `WikiService.resolveTarget` tiers become **wiki filename → wiki title → card filename → card title → ULID prefix**. Add `wiki-title` to `WikiResolveVia`. Within a tier, the existing rule still applies: the newest doc wins and the losers go into `ambiguous`.
- The renderer-side resolvers (`useWikiIndex`, `markdownWikilink`, `wikiCompletionMatching`) mirror the same tier order. Completion matches on titles and inserts `[[name|Title]]`, so links survive a later title change.
- Title collisions: the rename UI warns when another vault doc already has the title. It doesn't block.
- The tree, tabs, recents and favorites label docs by title, with the filename in a tooltip.

## Phases

**P1, navigation.** These are the main win.
1. The `wiki.json` store, the `prose.json` migration and a single recents store (D4).
2. A navigator rail in the Wiki panel: Recent, Favorites, vault tree, Pinned. It is collapsible, with a setting and a palette toggle. Docs can be dragged onto chat as context.
3. Inline rail search that replaces the popover. It shows breadcrumbs, highlighted excerpts and keyboard navigation, and jumps to the match. It fixes the card-search placeholder.
4. Title navigation (above).
5. Right-click file actions: new doc, new folder, rename title, move, duplicate, favorite, reveal in Explorer, and delete to the OS trash with a confirm. Delete calls the existing `wiki:delete`.
6. The Pinned section: non-linked folders outside the vault (D1).
7. A typed properties editor (`ProseProperties.vue`) in the read-mode metadata rail.
8. Wiki chrome: a View-menu entry, shortcuts (Ctrl+Shift+M moves from Prose), palette entries, and `tier` declarations for the Wiki sub-settings. The same card covers the small fixes in *Existing bugs*.

**P2, editing.**
9. Autosave, with disk-change and disk-delete alerts (`useProseFiles`, `ProseDiskAlert`).
10. Image paste and drop into the vault's `assets/` (`useProseImages`).
11. AI actions on a selection (`useProseAi`): Rewrite, Expand, Summarize, Continue.
12. A contents outline in edit mode.
13. **WYSIWYG editor with wikilinks (D2).** This ports the TipTap editor and the fidelity guard (`proseFidelity`) and adds a wikilink node, a `[[` completion, and a resolved/broken style. The source-mode toggle remains. Docs with wikilinks no longer trip the fidelity guard.

**P3, delete Prose.**
14. Re-route `.md` opens (`useFileOpen`, chat plan parts, `ChatPermissionPrompt`) per D6, and add Explorer **Move to Wiki** (D7). Pin to Prose becomes Pin to Wiki.
15. Remove Prose: panel registry and popout, `prose` panel id aliased to `wiki` for saved layouts, shortcuts, commands and menus, `prose.*` settings with a migration to `wiki.*` where a counterpart exists, `SettingsProse`, IPC and preload, `proseRecent`, watchers, and the Agents panel's "Prose AI" label.

## Existing bugs to fold in (card 8)

- Clicking a broken wikilink creates a doc without asking.
- The read view's contents and metadata toggles don't save back to settings.
- `kleron_open_doc`'s description is stale (it says Wiki hasn't shipped).
- The Wiki sub-settings have no `tier` declarations.

## Dropped

- Loose and untitled tabs, and **Save to…**.
- The Promote modal (replaced by Move to Wiki).
- Filename rename with link rewriting (D3).

## Open questions

- Target version: 0.29.0, or patches on 0.28.x?
- Does Pinned keep Prose's multi-root pins (any workspace folder), or only the PM root? The default is to keep multi-root.
