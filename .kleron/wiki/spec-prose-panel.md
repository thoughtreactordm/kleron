---
title: 'Spec: Prose Panel'
created: '2026-10-01T14:44:32.048Z'
updated: '2026-10-01T14:44:32.048Z'
---
# Spec: Prose Panel

> Upgrade the legacy Markdown panel into **Prose**: a Notion/Obsidian-style writing surface with a pinned-folder navigator, so Kleron can host prose-first projects (technical writing, docs-first starts) with full access to its agent workflows.
>
> Workstream: **WS27**. Target: **0.26.0**, on an integration branch.

## Why

The Markdown panel predates Dockview panels and the Monaco editor. Since the Wiki arrived it has become a second-class reader: one TipTap (`UEditor`) surface, explicit save, no file-watching, no frontmatter, no navigation beyond Explorer. Its one distinctive feature, **Kick Off / Remote** in `SpecToolbar`, duplicates card kickoff and chat.

A writer who starts a project as prose needs:

- a place to organize documents that isn't the code-oriented Explorer
- a WYSIWYG editor that is safe for git-tracked markdown
- the agent affordances Kleron is good at

## Current state (as of 0.25.1)

- `src/renderer/src/components/panels/MarkdownPanel.vue`: a `UTabs` strip; each tab is a full `UEditor` (`content-type="markdown"`) with slash and emoji menus, plus selection → drag-to-chat / Pin to Chat (`registerSelectionProvider('markdown')`). No read, source or split modes. No file-watching. No frontmatter handling.
- `SpecToolbar.vue`: bold / italic / code / H1 / bullet list, a dirty dot and Save, **Auto/Confirm**, **Remote**, and a **Kick Off** agent dropdown that calls `useKickoff().kickoff({ source: 'spec', … })`.
- State: `stores/markdown.ts` (`MarkdownDoc { id, filename, filepath, title, isDirty, content }`), `useMarkdownFiles` (save / open; untitled docs save to `{project}/docs/`), `useMarkdownPanel` (`openMarkdown`). Deprecated aliases `useSpecStore` and `useSpecFiles`.
- Entry points into the panel:
  - `useFileOpen` (Explorer `.md` outside `.kleron/`)
  - the `useWikiPanel` fallback
  - `Chat.vue` plan parts
  - `ChatPermissionPrompt.vue`
  - `TopMenu` Save / Save All
- Registration: panel id `markdown`, component `markdownPanel`, `minTier: 'lite'`, shortcut `markdown.toggle` (Ctrl+Shift+M), palette `view:markdown` and `panel:focus-markdown`, and a pop-out map entry in `PopoutShell.vue`.
- The Wiki uses a **different** engine pair: `shared/markdown/MarkdownEditor.vue` (CodeMirror) and `MarkdownViewer.vue` (markdown-it + Shiki). Its `WikiTabBar` and `WikiToc` are close to generic.

## Locked decisions

| # | Area | Decision |
|---|---|---|
| D1 | Identity | Markdown → **Prose**. Panel id `markdown` → `prose`, with an alias so saved layouts, pop-outs, palette commands and the shortcut resolve. Keep Ctrl+Shift+M. |
| D2 | Removals | Delete `SpecToolbar` Kick Off, Auto/Confirm and Remote; the `source: 'spec'` path in `useKickoff`; and the `useSpecStore` / `useSpecFiles` aliases. Card kickoff is untouched. |
| D3 | Engine | **TipTap (`UEditor`)** is the writing surface. A **source mode** toggle swaps in the CodeMirror `MarkdownEditor` for the same doc. |
| D4 | Fidelity | **Guard + fallback**: on open, round-trip the file (parse → serialize → normalized compare). If content would be lost, open in source mode with a banner explaining why. Write only on a real edit, never on open. Document the house serializer style. |
| D5 | Saving | **Debounced autosave** (~1s idle, plus on blur and tab switch). Ctrl+S forces a write. A `prose.autosave` setting restores manual save (dirty dot + close guard). |
| D6 | Frontmatter | **Editable properties block** above the body (Obsidian/Notion style). Display reuses the `WikiFrontmatter` renderer. YAML round-trips exactly, including key order and comments where possible. |
| D7 | Wiki relationship | **Independent panels.** Prose reuses `WikiTabBar` and `WikiToc` after generalizing them into shared components; the Wiki migrates to the shared versions. A **Promote to Wiki** action moves a doc into `.kleron/wiki/` and writes wiki frontmatter. |
| D8 | Navigator model | **Disk-backed.** The tree mirrors real folders and files; create, rename, move and delete are real file operations. Manual order is metadata. |
| D9 | Storage | `.kleron/prose.json` in the **PM root**, git-tracked. It holds pins, favorites and per-folder order maps. Writes are idempotent (content signature, no timestamp churn). **Recent** is local app state and never committed. |
| D10 | Pin scope | Any folder inside **any workspace root**, stored as `{ rootId, relPath }`. No pins outside the workspace in v1. |
| D11 | Navigator sections | Recent · Favorites · Pinned folders (trees) · Loose tabs · Search across pins. |
| D12 | Order | Per-folder ordered list in `prose.json`. Entries not in the map sort alphabetically after the ordered ones. Stale entries are pruned on read. |
| D13 | Plan routing | Chat plan cards and permission prompts open as **Loose tabs** (outside any pin) with **Save to…** into a pinned folder. |
| D14 | `.md` routing | Files under a pin always open in Prose. Wiki-vault files open in the Wiki. Everything else follows the new `prose.openIn` setting (`prose` \| `editor`, default `prose`). |
| D15 | Agent affordances | Keep selection → chat. Add doc/folder → chat context card from the navigator; **inline AI actions** (rewrite, expand, summarize, continue) via `kleron_delegate` (`taskClass: 'writing'`) shown as accept/reject suggestions; **live reload** of agent edits via file-watching, with a conflict prompt when there are local unsaved edits. |
| D16 | v1 blocks | Block drag handles plus a turn-into menu (`UEditorDragHandle`); paste or drop images into a sibling `assets/` folder, linked relatively. |
| D17 | Tiers | Everything is `minTier: 'lite'`: panel, navigator, AI actions and context cards. |
| D18 | Release | Minor bump to **0.26.0** on an integration branch. Card PRs target it. |

## Layout

```
┌─ Prose ───────────────────────────────────────────────────────────────┐
│ ┌ Navigator ─────┐ ┌ Tabs ─────────────────────────────┐ ┌ Contents ┐ │
│ │ 🔍 Search pins │ │ intro.md ● │ setup.md │ plan (loose)│ │ Intro    │ │
│ │ ▸ Recent       │ ├───────────────────────────────────┤ │  Goals   │ │
│ │ ▸ Favorites    │ │ ┌ Properties ──────────────────┐  │ │  Scope   │ │
│ │ ▾ 📌 docs/     │ │ │ status: draft   tags: [ … ]  │  │ │ Design   │ │
│ │   ▾ guides/    │ │ └──────────────────────────────┘  │ │          │ │
│ │     intro.md   │ │ ⠿ # Intro                         │ │          │ │
│ │     setup.md   │ │ ⠿ Paragraph…                      │ │          │ │
│ │ ▸ 📌 site/blog │ │                     [WYSIWYG|Src] │ │          │ │
│ │ ▸ Loose (2)    │ │                                   │ │          │ │
│ └────────────────┘ └───────────────────────────────────┘ └──────────┘ │
└───────────────────────────────────────────────────────────────────────┘
```

- `USplitter` holds three columns. The left rail is `USidebar` + `UTree`; both rails are resizable and collapsible, and their widths and collapsed state persist per panel instance.
- Nuxt UI first: `USidebar`, `UTree`, `USplitter`, `UEditor`, `UEditorDragHandle`, `UContextMenu`, `UInput`. No scoped CSS.

## `prose.json` shape

```ts
// src/shared/prose.ts
export interface ProsePin {
  id: string            // stable ulid
  rootId: string        // workspace root id
  relPath: string       // folder path relative to that root, '' = root
  label?: string        // optional display override
}

export interface ProseConfig {
  version: 1
  pins: ProsePin[]
  favorites: { rootId: string; relPath: string }[]
  order: Record<string, string[]>   // key `${rootId}:${folderRelPath}` → child names, in order
}
```

Recent docs live in local app state (per project) and never land in `prose.json`.

**Root ids on disk (WS27-2).** Workspace folder ids are re-minted every session, so they can't be committed. In `prose.json`, `rootId` is a portable **root key**: the folder's path relative to the PM root, with `.` for the PM root itself (e.g. `../kleron-site`). Main translates keys to session folder ids before the renderer sees anything, so renderer code always deals in real workspace folder ids. Entries for roots that aren't in the current workspace, or are claimed by another window, stay on disk untouched; they are hidden, not pruned.

## Fidelity guard (D4)

1. Load the raw file → TipTap parse → serialize → normalize both sides (line endings, trailing whitespace, equivalent bullet and emphasis markers).
2. If the normalized texts are equal, open in WYSIWYG. Track a `pristine` flag; while it is true, autosave is a no-op.
3. If they differ in content (not just style), open in **source mode** with a banner naming what would be lost (e.g. "HTML block", "footnote", "table alignment"). The user can force WYSIWYG, which accepts the loss.
4. The house style (e.g. `-` bullets, `*` emphasis, ATX headings, fenced code) is documented here and applied consistently, so Prose-authored files never churn.

**As built (WS27-4).** `src/renderer/src/utils/proseFidelity.ts`:

- The round-trip runs headlessly through TipTap's `MarkdownManager`, using the same markdown-relevant extensions as the panel's `UEditor` (StarterKit, Image, Mention) and the same `PROSE_MARKDOWN_OPTIONS`.
- "Same content" is judged by rendering both sides with markdown-it (`html`, `linkify`) and comparing the HTML. The comparison ignores paragraph wrapping and whitespace at block tags, so loose and tight lists and autolinked URLs count as style.
- A construct scan of the original names the losses for the banner: HTML block, inline HTML, table, task list, footnote, reference link. Anything else that changes the render shows as "formatting the editor can't represent".
- Frontmatter is split off before the check (`splitFrontmatter` in `utils/frontmatter.ts`) and re-attached verbatim on every WYSIWYG edit.
- There is no separate `pristine` flag. A tab's `isDirty` is "content differs from `savedContent`". WYSIWYG is fed the guard's serialization (`wysiwygBody`), and any editor output that still normalizes to it maps back to the exact original text (`wysiwygFrom`). Load-time echoes (TipTap's trailing paragraph) and undoing back to the start therefore leave the tab clean and byte-identical.
- Source mode is the shared CodeMirror `MarkdownEditor` over the whole file. Returning to WYSIWYG re-runs the guard and stays in source if content would be lost, unless the banner's **Edit in WYSIWYG anyway** is used.
- Command: palette entry **Prose: Toggle Source Mode** (`prose:toggle-source`). Shortcut: `prose.toggleSource`, default Ctrl+Alt+S, panel-scoped. Ctrl+E is TipTap's inline code.

**House style** (what Prose writes, pinned by tests in `proseFidelity.spec.ts`): `-` bullets, `*` emphasis, `**` strong, ATX `#` headings, fenced code, `---` rules, two-space list indentation, one blank line between blocks.

**Coverage note.** Across this repo's own markdown at the time of building, about 54% of files open in source mode. Almost all of them hit task lists (154) or tables (89), because the Prose `UEditor` has no TaskList or Table extension. Adding those (WS27-17 covers tables) is the biggest lever for WYSIWYG coverage.

## Live reload and conflicts (D15)

- Watch every open file plus the pinned folder trees (main-process watcher; reuse existing fs-watch plumbing).
- External change while the tab is clean: reload in place, preserving the cursor and scroll position when possible.
- External change while there are unsaved local edits (inside the autosave window, or in manual-save mode): pause autosave and show a conflict prompt with **Keep mine / Take theirs / Compare** (Compare opens the existing diff view).

## Inline AI actions (D15)

- Triggers: a selection bubble menu and slash menu entries: Rewrite, Expand, Summarize, Continue writing.
- Runs `kleron_delegate` with smart routing (`taskClass: 'writing'`) and passes the selection plus surrounding section as context.
- The result renders as an inline suggestion (insert/delete decorations) with Accept / Reject. While a suggestion is pending, the doc is not autosaved past the suggestion.
- Failures go through `notifyError` with a Retry action.

**As built (WS27-14).** `src/renderer/src/composables/useProseAi.ts`, `src/renderer/src/utils/proseAi.ts`:

- **Backend.** The renderer can't call `kleron_delegate`, so main exposes `prose:ai-start` / `prose:ai-await` / `prose:ai-cancel`. They resolve the model with `resolveDelegateModel({ hints: { taskClass: 'writing' } })` and run on `delegateJobService`, so smart routing, escalation and the route log all apply. With no default delegate and no ladder, the error toast offers **Open settings**.
- **Agents panel.** Jobs are filed under the owner `detached:prose` (`PROSE_AI_OWNER`), and their task events go out with it as `agentId`. `backgroundTasks` keeps `detached:*` owners in memory only, newest 20, and never persists them. The Agents panel lists them in a **Prose AI** section, using the `SubagentRow` it shares with `AgentRunCard`.
- **Target.** A selection is used as is. A bare caret takes its text block. **Continue** inserts after the caret's top-level block, and sends the section up to that block. Rewrite, Expand and Summarize also send the enclosing section (heading to the next heading of the same level) as context. Code blocks are refused.
- **Suggestion.** The doc is never edited while a suggestion is pending. A ProseMirror plugin maps the target range through edits, marks it (in progress: tinted; ready: struck through), and puts a widget at its end that `ProseAiSuggestion.vue` teleports into. Autosave therefore can't write suggestion text, and Reject leaves the file byte-for-byte unchanged. Accept is one undoable `replaceRange` with a maximally open slice, so a rewritten sentence stays in its paragraph. If the range is deleted or the doc reloads from disk, the suggestion is dropped and its job is cancelled. A failed run stays in place, so Retry reruns the same range.
- **Entry points.** A selection bubble (`ProseAiMenu.vue`: Rewrite plus icon buttons, and a "Rewrite as…" instruction input), an **AI** group in the `/` menu (`aiItems` from `useEditorMenuItems`, run through a `proseAi` `UEditor` handler), the right-click menu, the block handle menu, and palette entries `prose:ai-rewrite|expand|summarize|continue`. The block menu (`proseAiBlockTarget`) acts on the whole block. On a top-level heading it acts on the whole section: the body under the heading, subsections included, with the heading kept; Continue there writes at the section's end.
- **Keys.** While a suggestion is pending, Esc cancels or rejects it and Mod+Enter accepts it.
- **Setting.** `prose.ai.enabled` (default on, `minTier: 'lite'`) hides every entry point and gates the palette commands.

## Promote to Wiki (D7)

- Moves the file into `.kleron/wiki/<slug>.md`, adds or merges wiki frontmatter (title and the wiki's required keys), and opens it in the Wiki panel. The Prose tab closes.
- Before moving, a confirm dialog shows the target name and any links that will break.
- **Images move with the doc** (WS27-15). Images linked from the doc's sibling `assets/` go into an `assets/` folder beside the wiki doc, so their `assets/<name>` links don't change. An image that another doc in the same folder also links is copied, not moved. Other relative links are re-based so they still reach their files, and the dialog lists them as pointing outside the vault.
- The wiki doc is written through the wiki's create path, which keeps the doc's own `created` and every other property as foreign frontmatter.

## Out of scope / backlog

- `[[wikilinks]]` between prose docs: `[[` autocomplete across pins, follow links, rename-safe updates. Updating inbound links on move depends on this index.
- Rich blocks: GFM tables UI, `> [!note]` callouts, `$…$` math, mermaid fences.
- Pins outside the workspace (absolute paths with a local-only overlay).
- Moving a doc rewrites **only that doc's own** relative links (e.g. images) in v1.

## Governance

- Every card ships its own palette entries, shortcuts, settings keys (in `src/shared/settings/schema.ts` + the matching settings tab component) and `tier` metadata, per standing policy.
- New settings keys: `prose.autosave` (bool, default true), `prose.autosaveDelayMs`, `prose.openIn` (`prose` | `editor`), `prose.rails.navigator`, `prose.rails.toc`. All lite.
- Run `npm run lint && npm run typecheck` before each card goes to review.

## Cards

| Card | Title | Depends on |
|---|---|---|
| WS27-1 | Prose shell + Markdown retirement | — |
| WS27-2 | `prose.json` schema + IPC | — |
| WS27-3 | Shared tab bar + TOC (generalize Wiki components) | 1 |
| WS27-4 | Fidelity guard + source mode | 1 |
| WS27-5 | Navigator rail | 1, 2 |
| WS27-6 | Navigator file operations + manual order | 5 |
| WS27-7 | Search across pins | 5 |
| WS27-8 | Open routing: loose tabs, Save to…, `prose.openIn` | 5 |
| WS27-9 | Doc/folder as chat context | 5 |
| WS27-10 | Frontmatter properties block | 4 |
| WS27-11 | Autosave + live reload + conflicts | 4 |
| WS27-12 | Block drag handles + turn-into | 4 |
| WS27-13 | Paste/drop images to `assets/` | 4 |
| WS27-14 | Inline AI actions | 4 |
| WS27-15 | Promote to Wiki | 10 |
| WS27-16 (backlog) | Wikilinks between prose docs | 6 |
| WS27-17 (backlog) | Rich blocks: tables, callouts, math, mermaid | 4 |

**Parallel lanes once 1 + 2 land:** the editor lane (4 → 10, 11, 12, 13, 14) touches TipTap/editor files; the navigator lane (5 → 6, 7, 8, 9) touches the rail and `prose.json`; 3 is independent. Cards 8 and 11 both add settings keys and touch `useFileOpen`/fs-watch, so serialize them.
