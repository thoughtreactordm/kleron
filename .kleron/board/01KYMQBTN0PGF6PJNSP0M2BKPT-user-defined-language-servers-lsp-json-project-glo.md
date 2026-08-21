---
taskId: 01KYMQBTN0PGF6PJNSP0M2BKPT
title: 'User-defined language servers: lsp.json (project + global)'
status: in-review
priority: medium
labels:
  - editor
  - main
  - codemirror
  - lsp
workstream: WS15
workstreamId: WS15-13
dependsOn:
  - 01KYMQABVKCCMW3611AJ4NW5M8
effort: medium
order: 6
created: '2026-07-28T16:01:45.118Z'
updated: '2026-08-21T00:33:06.157Z'
---
**Agent:** _tbd_ (effort: medium) · the actual "load your own" answer — a declarative file over the registry seam from WS15-11.

**Goal:** A user can point Kleron at any language server they have installed by writing a small JSON file, with no rebuild and no restart. Bad configs surface as a status in the editor, never a silent no-op.

### Scope
- **Two files, merged:** `~/.config/kleron/lsp.json` (global, per-user) overridden by `.kleron/lsp.json` (per-project, git-tracked alongside the rest of `.kleron` — see [[kleron-pm-files-tracked]], so idempotent writes / no timestamp churn if we ever write it programmatically). Both merged over the builtins by `id` via `mergeRegistries` from WS15-11.
- **Schema** — the serializable subset of `LanguageServerConfig` (`serverRegistry.ts:52`): `id`, `command`, `args: string[]`, `extensions: string[]` and/or `languageIds: string[]`, `rootMarkers: string[]`, `serverLanguageIds?`, `initializationOptions?`, `env?`, `initializeTimeoutMs?`, `requestTimeoutMs?`, `enabled?`. No function values — `PerRoot<T>` stays code-only.
  - `extensions` is the ergonomic front door (users think in `.go`, not language ids); it desugars into language ids and an entry the WS15-12 path can resolve.
  - Don't invent syntax. Field names should read like Zed's `lsp` block / Helix `languages.toml` so people can port a config they already have. Document the mapping in the spec.
- **Loader** `src/main/services/lsp/userServers.ts` — read, parse, validate, and convert to `LanguageServerConfig[]`. Node-only (no `electron` import) so it stays unit-testable ([[vitest-no-electron-stub]]).
- **Resolution:** a bare `command` goes through `findExecutable()` (`serverPaths.ts:136`) — PATH plus Windows `PATHEXT` handling is already correct. Support an optional `searchDirs` for the `~/.cargo/bin` class of problem (a GUI app launched from a desktop entry does not inherit a shell's PATH — the exact bug `rustAnalyzerSearchDirs` exists to work around; user configs hit it too).
- **Failure is a status, not a crash:** an unparseable file, an unknown field, or a `command` that resolves to nothing all produce a config carrying `unavailableReason` — which `EditorLspStatus.vue` already renders. A malformed global file must not take down the builtin servers.
- **Watcher** on both paths → `rebuildLanguageServers()` → affected sessions restart, open documents resync. Debounce; editors save these files mid-edit.
- Precedence, documented and tested: builtins < global < project. A user config may override a builtin `id` (e.g. point `rust-analyzer` at a nightly build) or disable it via `enabled: false`.

### Verify
- Unit: schema validation accept/reject cases, desugaring `extensions` → language ids, merge precedence across all three layers, malformed-file isolation (vitest).
- End to end with a real server not shipped by Kleron — `gopls` — declared only in `.kleron/lsp.json`: open a `.go` file, get completions, hover, diagnostics, go-to-definition.
- Edit `lsp.json` while the app runs: server restarts, no app restart, open docs resync.
- Point `rust-analyzer`'s `id` at a different binary path in the project file: the override wins over the builtin.
- Corrupt the global file: builtin TS/Vue still work, editor status explains the parse error.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS15-11. Parallel to the language-id card, but end-to-end verification needs it (a `.go` file must resolve to a language id first) — coordinate or verify with an extension WS15-12 already covers. Branch `ws15/lsp-user-servers`. Push → in-review. Context: [[spec-codemirror-editor]].
