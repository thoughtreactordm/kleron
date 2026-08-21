---
taskId: 01KYMQYV2H3C4NVBAFT0DPFE59
title: 'Godot: GDScript via the editor''s built-in language server'
status: in-review
priority: medium
labels:
  - editor
  - main
  - renderer
  - codemirror
  - lsp
  - godot
workstream: WS15
workstreamId: WS15-17
dependsOn:
  - 01KYMQY0QY0CKWVNGHBAKXBGAX
  - 01KYMQCHX5S57E12XHHPZF9N5G
effort: medium
order: 0
created: '2026-07-28T16:12:08.143Z'
updated: '2026-08-21T12:36:32.335Z'
---
**Agent:** _tbd_ (effort: medium) · Godot has no server to install — it hosts one inside the running editor and you connect to it.

**Goal:** With the Godot editor open on a project, opening a `.gd` file in Kleron gives completions, hover, diagnostics and go-to-definition. With Godot closed, the editor says so calmly and connects the moment Godot launches. Deliberately self-contained so it can be extracted later.

### Scope
- **Verify the wire protocol before writing code.** Current Godot serves LSP on a plain socket with standard Content-Length framing (nvim-lspconfig connects with a bare socket), but Godot 3.x used a WebSocket variant. Confirm against the Godot version being targeted. If a WebSocket handshake turns out to be required, that is a *transport variant* — extend `LspTransport` from WS15-16 properly and flag it, do not bolt a handshake into the Godot config.
- **Catalog entry** `godot` (in the WS15-14 catalog): `transport: { kind: 'tcp', host: '127.0.0.1', port: 6005 }`, no `command`, `languageIds: ['gdscript', 'gdshader']`, `rootMarkers: ['project.godot']`. Port is Godot's own default (Editor Settings → Network → Language Server); users who changed it override the entry from `lsp.json` (WS15-13) — **no new settings key**, the override path already exists. Note that in the WS15-15 row description.
- **Status wording matters here.** "Waiting for the Godot editor (127.0.0.1:6005)" is the *normal* state for anyone who hasn't launched Godot yet, and must read as informational, not broken. Uses the `waiting` state from WS15-16.
- **Grammars** (`src/renderer/src/codemirror/languages/gdscript.ts`):
  - `gdscript` (`.gd`) — a hand-written `StreamLanguage` tokenizer, same approach as the existing `shell` loader (`languages.ts:133`). A real Lezer grammar is out of scope. Cover: keywords (`func`, `var`, `const`, `extends`, `signal`, `class_name`, `await`, `match`), annotations (`@export`, `@onready`, `@tool`), node paths (`$Node/Path`, `%UniqueName`), strings incl. `"""`, comments, numbers, and indent-based structure. GDScript is Python-shaped, so the python mode is a reasonable reference point for the indentation behavior.
  - `gdshader` (`.gdshader`, `.gdshaderinc`) — `legacy-modes/mode/clike` is close enough (GLSL-derived); do not hand-write one.
  - `.tscn` / `.tres` / `.godot` / `.import` → `legacy-modes/mode/properties` (already installed) — INI-ish, readable, good enough. Not a language server target.
- Extend `EXTENSION_LANGUAGES` / `FILENAME_LANGUAGES` (`project.godot`) and the Shiki alias table, per the standing sync contract in the `languages.ts` header.
- **Extraction hygiene** (explicit requirement): every Godot-specific line lives in exactly two places — the one catalog entry and `codemirror/languages/gdscript.ts`. Removing Godot must be deleting one file and one entry. Grammars stay lazy dynamic imports, so a user who never opens a `.gd` file pays nothing.
- **Out of scope, recorded on the card:** Godot's DAP server (port 6006) — Kleron has no DAP client, and adding one is its own decision, not a WS15 card. Same for play/build-from-editor and scene awareness.

### Verify
- Godot editor open on a real project: `.gd` file gives completions (including `$Node` paths and `self.` members), hover, live diagnostics, and go-to-definition across scripts.
- Godot **closed**: status reads as waiting, no error toast, no log spam; launch Godot → connects without any action in Kleron.
- Close the tab / dispose the session → Godot's own LSP is unaffected and the editor keeps running (the non-owned-lifecycle guarantee from WS15-16).
- `.gd` highlights keywords, annotations, strings and comments; `.tscn` and `project.godot` open readable.
- Kill Godot mid-session → status flips to waiting, reconnects cleanly on relaunch, open documents resync.
- Bundle: initial renderer chunk unchanged; the GDScript grammar loads only on first `.gd` open.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS15-16 (transport) and WS15-14 (catalog, which carries WS15-12's language work transitively). Verify in the GUI from the main checkout with a real Godot project, not a worktree ([[runs-app-from-main-checkout]]). Branch `ws15/godot-lsp`. Push → in-review. Context: [[spec-codemirror-editor]].
