---
title: 'Spec: CodeMirror Editor'
created: '2026-07-27T03:35:33.094Z'
updated: '2026-07-27T03:39:37.462Z'
---
> Replace Monaco wholesale with CodeMirror 6 across all three editing surfaces — an editor that is Kleron's own, not a VS Code clone embedded in a panel.

**Status:** resolved (design locked 2026-07-26) · Workstream **WS15** · branch `experiment/codemirror-editor` — full replace on the branch; **the branch is the rollback**. Supersedes WS8-1 (Monaco polish), absorbs WS8-2 (save-slow) fix-by-design, WS8-3 (split view) rebases onto CM if this lands.

## 1. Premise

Monaco gives us a cheap VS Code clone: its look barely bends, its action system is closed, and its 5 MB + five workers are mostly dead weight for how Kleron uses it. CodeMirror 6 is modular, themable at the token level, and its commands are plain functions — which lets the editor integrate with Kleron's palette, theming, and agent workflows as a first-class citizen instead of an embedded foreign app. This is an experiment: if it gets too grueling, delete the branch.

## 2. Decisions (locked)

| Dimension | Decision | Rationale |
|---|---|---|
| Language intelligence | **LSP over IPC** — main-process server manager, one unified CM client | Generalizes the existing rust-analyzer bridge; real tsserver beats Monaco's single-file worker |
| Scope | **All three surfaces, one pass** (CodeTab, DiffTab, MarkdownEditor) | No two-engine state at branch end |
| Coexistence | **Full replace on branch** — Monaco deleted as each surface converts | Honest evaluation; no dual-engine plumbing |
| Theming | **Native engine, match-UI default** — chrome derived from app Tailwind palette | Kills the VS Code look at the root |
| Syntax colors | **Curated palettes** (3–4, hand-designed, light/dark/dim/oled variants) via new `editor.syntaxPalette` | Predictable quality; Shiki maps to the same palettes |
| Diff | **Interactive review surface** — `@codemirror/merge`, chunk accept/reject, editable modified side | Turns agent diffs into an act-on-it surface; Monaco diff was view-only |
| Wiki editor | **Parity only** — raw markdown + wikilink completion; **no live-preview provisions** | Rendered view/edit toggle already covers preview |
| Minimap / sticky scroll | **Cut** (settings keys deleted) | No solid CM equivalent; minimap is peak VS Code identity anyway |
| AI completion | **Extension point only** — async ghost-text provider contract defined, not built | Keeps the branch focused; future ollama-delegate feature |
| Commands | **Full registry** — single source generates CM keymaps + palette entries | Replaces the 4 hardcoded Monaco action IDs |
| LSP lineup | **TS + Vue (Volar) + Rust** on the unified client day one | Kleron itself is Vue; Monaco never handled SFCs |
| Process | Workstream **WS15** + cards, this spec | Phases stay reviewable and abandonable |

## 3. Architecture

### Renderer — `src/renderer/src/codemirror/` (replaces `src/renderer/src/monaco/`)

| Module | Role |
|---|---|
| `createEditor.ts` | EditorView factory; Compartment-based reconfiguration wired to `useSettingsStore` (no editor recreation on settings change) |
| `docRegistry.ts` | Port of `modelRegistry` semantics: path ↔ doc, refcounts, language detection, unchanged cross-instance dedup. Engine-agnostic. |
| `commandRegistry.ts` | `{id, label, category, keybinding, run(view)}` — generates keymaps and auto-populates the command palette with shortcut hints |
| `theme/` | Chrome derivation (`buildMatchUIColors` + `cssColor.ts` → `EditorView.theme`) + curated `HighlightStyle` syntax palettes |
| `languages.ts` | Lazy `@codemirror/lang-*` loading (+ `legacy-modes` for shell etc.); replaces Monaco language registry |
| `lsp/` | Unified LSP client extension: doc sync, completions, hover tooltips, diagnostics→lint, go-to-def/references, symbols. Ports the pure LSP↔editor conversion helpers from `rustLanguage.ts`. |
| `completion.ts` | Source composition: LSP + word + wiki (`wikiCompletionMatching` ports as-is) + snippets; documented slot for a future async ghost-text provider (debounce/cancel contract) |

### Main process — `LanguageServerManager`

Spawns/manages language servers per project+language (typescript-language-server, vue-language-server, rust-analyzer), JSON-RPC framing, crash/restart handling, IPC bridge (request/response + diagnostics push). The existing rust-analyzer IPC bridge is the prototype; it gets ported onto this and its bespoke path deleted.

### Store seams (the only two Monaco leaks in `stores/code.ts`)

- `getActiveEditorInstance()` → returns `EditorView`
- `runEditorAction(monacoActionId)` → `runEditorCommand(registryId)`

Everything else in the store API is engine-agnostic; the ~19 call sites (chat diff cards, explorer, git, kanban, wiki, review bridge…) go through `useFileOpen`/`useEditorPanel` and don't change.

## 4. What ports untouched vs. dies

**Ports untouched:** `formatterCoordinator`/Prettier/Biome (string-in/string-out + IPC; only the editor-apply seam is rewritten — and it becomes non-blocking, which *is* the WS8-2 fix), `wikiCompletionMatching`, `cssColor.ts`, LSP conversion helpers, Shiki (stays for chat/inline previews, theme-synced to the same palettes).

**Dies:** `monaco.ts`, `monaco-env.ts`, `tsConfig.ts` (replaced by real tsserver), `editorNavActions.ts` (replaced by registry), `decorations.ts` (**already dead code — zero consumers; do not port**), `monaco-themes` catalog + `editor.theme` picker, Monaco JSON worker (settings.json validation → `codemirror-json-schema`).

## 5. Settings disposition

Executed in WS15-9; per standing policy each card also ships its own new keys + palette entries.

| Disposition | Keys |
|---|---|
| Keep as-is | `fontFamily`, `fontSize`, `fontLigatures`, `lineHeight`, `padding.*`, `tabSize`, `insertSpaces`, `folding`, `lineNumbers` (incl. relative), `renderLineHighlight`, `scrollBeyondLastLine` (→ `scrollPastEnd`), `guides.indentation` (indentation-markers ext), `matchBrackets` (→ boolean), `hover.enabled`/`hover.delay`, `formatter`, `formatOnSave`, `formatOnPaste`, `autoSave`, `autoSaveDelay`, `externalCommand`, `externalArgs`, `wordWrap` (drops `bounded`) |
| Simplify/merge | `autoClosingBrackets` + `autoClosingQuotes` → one `autoClosingPairs` boolean (`closeBrackets`); `renderWhitespace` → `none`/`trailing`/`all`; suggestion cluster (`quickSuggestions`, `suggestOnTriggerCharacters`, `acceptSuggestionOnEnter`, `tabCompletion`, `wordBasedSuggestions`) → leaner autocomplete keys; `cursorBlinking` → `blink`/`solid` |
| Cut | `minimap`, `stickyScroll`, `theme`, `mouseWheelZoom`, `smoothScrolling`, `cursorStyle`, `bracketPairColorization`, `guides.bracketPairs`, `linkedEditing`, `formatOnType`, `snippetSuggestions` |
| New | `editor.syntaxPalette`, per-language LSP toggles (`editor.lsp.typescript` / `.vue` / `.rust`), `editor.relativeLineNumbers` if not folded into `lineNumbers` |
| Deferred | `inlayHints`, `parameterHints` (need LSP maturity; CM has no built-in inlay hints — custom widget work) |

## 6. Risks

- **TS intelligence gap** between CodeTab conversion (WS15-3) and LSP landing (WS15-6/8) — mid-branch the editor has syntax + local completions only. Acceptable on an experiment branch.
- **Volar config surface** — three servers day one; Volar is the fussiest (TS plugin handshake, workspace config).
- **CM has no `automaticLayout`** — panels need a `ResizeObserver` in `createEditor`.
- **Merge-view perf** on very large agent diffs — verify against real chat-diff payloads early in WS15-5.
- **Same-file-in-two-views**: CM docs are per-view; `docRegistry` keeps the store's existing dedup semantics (a file focuses its existing tab rather than opening twice), so live multi-view sync is out of scope.

## 7. Card breakdown — WS15

| Card | Title | Depends |
|---|---|---|
| WS15-1 | CM foundation: packages, createEditor, docRegistry, languages | — |
| WS15-2 | Native theme engine + curated syntax palettes | 1 |
| WS15-3 | CodeTab conversion (incl. non-blocking format-on-save = WS8-2 fix) | 1, 2 |
| WS15-4 | Editor command registry + palette/keybindings | 3 |
| WS15-5 | DiffTab → interactive merge/review surface | 1, 3 |
| WS15-6 | LSP core: LanguageServerManager + unified CM client | 1 |
| WS15-7 | Wiki MarkdownEditor conversion | 1 |
| WS15-8 | LSP servers: TS + Volar + rust-analyzer port | 6 |
| WS15-9 | Settings prune + settings.json schema validation | 2, 3, 5 |
| WS15-10 | Monaco rip-out + bundle verification | 4, 5, 7, 8, 9 |

### Parallelization

Serial spine: 1 → 2 → 3. After 3: (4, 5) ∥ (6 → 8) ∥ 7. Then 9 → 10. **Caution:** worktree agents cut from `main` ([[worktree-agents-branch-off-main]]) — this work lives on `experiment/codemirror-editor`, so run cards sequentially on the branch or in worktrees explicitly based on it, never off main. WS15-6/8 touch `src/main/ipc/` + preload — serialize against any other card touching those files (file-overlap rule).

## 8. Verification

- Per-card verify blocks (see cards) + `npm run lint && npm run typecheck` per phase.
- End-state smoke: every editor entry point exercised — file explorer, chat diff card, chat file reference, git actions, kanban, wiki toolbar, settings content, review bridge, palette file/command modes.
- LSP acceptance: open the Kleron repo itself — dot-completions, hover, go-to-def across files in `.ts` and `.vue`; rust-analyzer parity with today's bespoke bridge.
- Bundle comparison: build size + renderer startup time before/after Monaco removal, recorded in this doc.

## Related

[[spec-artifacts]] · WS8 (Editor & Monaco — superseded/absorbed) · [[worktree-agents-branch-off-main]] · [[runs-app-from-main-checkout]]
