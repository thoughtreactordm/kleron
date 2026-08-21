---
taskId: 01KYMQB6EPSX4V8DWJ5CB3E0P4
title: Language id expansion + decouple highlighting from LSP ids
status: in-review
priority: medium
labels:
  - editor
  - renderer
  - codemirror
  - lsp
workstream: WS15
workstreamId: WS15-12
dependsOn:
  - 01KYMQABVKCCMW3611AJ4NW5M8
effort: medium
order: 21
created: '2026-07-28T16:01:24.436Z'
updated: '2026-08-20T22:58:31.147Z'
---
**Agent:** _tbd_ (effort: medium) · a `.go` file is `plaintext` today — no language id means no server can ever attach.

**Goal:** The extension table covers the languages people actually bring servers for, and an unknown language id no longer blocks LSP. Highlighting stays a curated closed set; the LSP side accepts any string, so someone can wire up Nim with no grammar and still get diagnostics and completions on a plaintext-highlighted buffer.

### Scope
- `src/renderer/src/codemirror/languages.ts` — extend `LANGUAGE_IDS`, `EXTENSION_LANGUAGES`, `FILENAME_LANGUAGES` and `LOADERS` with: **go** (`@codemirror/lang-go`, real Lezer grammar), **php** (`@codemirror/lang-php`), **c / cpp / java / csharp / objective-c / kotlin / scala** (`legacy-modes/mode/clike`, one loader parameterised per dialect), **ruby**, **sql**, **toml**, **swift**, **lua**, **dockerfile**, **xml**, **perl**, **powershell** (all already present in the installed `@codemirror/legacy-modes`). Add the two new deps; everything else is already on disk.
- **Decoupling:** `LspLanguageId` is already `string` (`src/shared/lsp.ts:27`) — make the renderer honor that. `languageIdFromPath()` keeps returning a closed `LanguageId` for *highlighting*, but the LSP document open path must be able to carry an id the highlighting registry doesn't know, falling back to `plaintext` syntax. Today an unrecognised extension short-circuits to `plaintext` and nothing downstream can recover the real language.
  - Concretely: add `lspLanguageIdFromPath()` (or extend the return to `{highlight, lsp}`) so a user config declaring `extensions: ["nim"]` gets `didOpen` with `languageId: "nim"` while the buffer renders as plaintext.
- `FILENAME_LANGUAGES` additions: `Dockerfile`, `Makefile`, `go.mod`/`go.sum`, `Gemfile`, `Cargo.toml`.
- Keep the alias table in `src/renderer/src/utils/shiki.ts` in sync — the `languages.ts` header comment makes this a standing contract, and chat/explorer previews must agree with the editor on what a file is.
- Filesize discipline: every new grammar is a lazy dynamic `import()` like the existing loaders. Nothing new lands in the initial chunk — verify in the build output.

### Verify
- Open a `.go`, `.php`, `.c`, `.rb`, `.sql`, `.toml` file: correct highlighting, correct language id in the LSP status surface.
- A file with an extension only a *user config* names (no grammar) opens as plaintext but still reports its LSP language id.
- Chat inline preview and editor agree on language for each new extension.
- Bundle: initial renderer chunk unchanged; new grammars load on demand.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS15-11 (needs the renderer to have stopped gating from a static language map). Parallel to the user-config card. Branch `ws15/lsp-language-ids`. Push → in-review. Context: [[spec-codemirror-editor]].
