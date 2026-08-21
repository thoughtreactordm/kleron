---
taskId: 01KYMQCHX5S57E12XHHPZF9N5G
title: 'Known-server catalog: detect-only, bundle nothing'
status: in-review
priority: medium
labels:
  - editor
  - main
  - codemirror
  - lsp
workstream: WS15
workstreamId: WS15-14
dependsOn:
  - 01KYMQABVKCCMW3611AJ4NW5M8
  - 01KYMQB6EPSX4V8DWJ5CB3E0P4
effort: medium
order: 1
created: '2026-07-28T16:02:08.932Z'
updated: '2026-08-21T00:51:44.574Z'
---
**Agent:** _tbd_ (effort: medium) · rust-analyzer × N — someone writing Go already has gopls.

**Goal:** Kleron recognises the language servers people actually run, finds them on PATH, and uses them with sane defaults — without shipping a single extra binary. A Go, Python, or PHP developer opens their project and gets IntelliSense with zero configuration and zero download.

### Scope
- `src/main/services/lsp/catalog.ts` — one entry per known server, in the exact shape the rust-analyzer config already uses (`serverRegistry.ts:299`): command name, optional `searchDirs`, `languageIds`, `rootMarkers`, `initializationOptions`, timeouts, and an `unavailableReason` string written for a human ("gopls was not found on PATH or in $GOPATH/bin"). Merged into the registry below user configs.
- Initial catalog — keep it to servers with a single well-known binary and no per-project bootstrap:
  - **gopls** (go; markers `go.mod`, `go.work`, `.git`; search `$GOPATH/bin`, `~/go/bin`)
  - **basedpyright** / **pyright-langserver** (python; markers `pyproject.toml`, `setup.py`, `.git`) and **ruff server** (python, lint/format alongside)
  - **intelephense** and **phpactor** (php; markers `composer.json`, `.git`)
  - **clangd** (c/cpp/objective-c; markers `compile_commands.json`, `CMakeLists.txt`, `.git`)
  - **lua-language-server**, **zls** (zig), **ruby-lsp**, **bash-language-server**, **taplo** (toml), **yaml-language-server**
  - Where two servers serve one language (basedpyright + ruff, intelephense + phpactor), registry declaration order is the preference order — the multi-server-per-language path already works, it is how Volar and tsserver coexist for `.vue`.
- **Bundling policy, written down in the spec:** bundle JS-based servers (Kleron already ships a Node runtime — `nodeRuntime()` in `serverPaths.ts:30` — and `electron-builder.yml` already unpacks them from the asar); detect everything native. This is the line Helix and Zed land on and it is why rust-analyzer was already detect-only. No new bundled servers in this card.
- `PATH` reality check: reuse the `rustAnalyzerSearchDirs` lesson generally — a GUI app launched from a desktop entry does not inherit a login shell's PATH, so per-catalog-entry `searchDirs` are load-bearing, not decoration.
- Every catalog entry stays disable-able via `editor.lsp.disabled` from WS15-11.

### Verify
- On a machine with `gopls` installed: open a Go project, get completions / hover / diagnostics / go-to-definition with no config file at all.
- On a machine *without* it: opening a `.go` file shows "gopls was not found…" in `EditorLspStatus` — not an error toast, not silence.
- Python project with both basedpyright and ruff present: both attach, diagnostics from both render, preference order respected for hover.
- A catalog entry overridden by `.kleron/lsp.json` takes the user's version (precedence from WS15-13 holds).
- Startup cost: registry construction stats a bounded number of paths — measure it, and confirm no regression in cold app start.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS15-11 and WS15-12 (a catalog entry is useless until its extension resolves to a language id). Branch `ws15/lsp-server-catalog`. Push → in-review. Context: [[spec-codemirror-editor]].
