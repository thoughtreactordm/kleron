---
taskId: 01KYGTC5PGSEGXNBHVH1M9EBE4
title: 'LSP core: LanguageServerManager (main) + unified CM client'
status: in-progress
priority: high
labels:
  - editor
  - renderer
  - codemirror
  - lsp
  - main
workstream: WS15
workstreamId: WS15-6
dependsOn:
  - 01KYGT9DYA0PJMV4D23CDQ3TP9
effort: xhigh
order: 1
created: '2026-07-27T03:37:24.431Z'
updated: '2026-07-27T23:33:09.801Z'
---
**Agent:** _tbd_ (effort: xhigh) · the architectural heart: real language servers over IPC, one protocol path.

**Goal:** A main-process `LanguageServerManager` spawns and supervises language servers per project+language, bridged over IPC to a single CM LSP client extension providing completions, hover, diagnostics, go-to-def/references, and document symbols. Generalizes the existing rust-analyzer pattern — no servers wired yet (WS15-8).

### Scope
- Main: `src/main/services/LanguageServerService.ts` — spawn config per language, stdio JSON-RPC framing (Content-Length), initialize/shutdown lifecycle, crash restart with backoff, per-project instances keyed by workspace root. Study the existing rust-analyzer service for the pattern to generalize.
- `src/main/ipc/` — new handlers: `lsp:request` (request/response), `lsp:notify` (didOpen/didChange/didClose), push channel `lsp:diagnostics` + `lsp:status`. Preload bridge in `src/preload/`.
- Renderer `codemirror/lsp/client.ts` — document sync (debounced didChange, versioned), completion source (LSP kinds → CM `Completion` types), `hoverTooltip`, diagnostics → `@codemirror/lint` setLint, go-to-definition (cross-file via `useEditorPanel().openFile` — same routing `editorNavigation.ts` did), references + symbols surfaced through the WS15-4 registry commands (enable the disabled stubs).
- Port the pure LSP↔editor conversion helpers from `src/renderer/src/monaco/rustLanguage.ts` (completionKind, symbolKind, severity, range mappers — already portable, retarget to CM positions).
- Settings keys `editor.lsp.*` (schema first + SettingsEditor UI + palette, standing policy).
- Keep test-reached code electron-free ([[vitest-no-electron-stub]]) — protocol framing + converters as pure modules with vitest coverage.

### Verify
- Unit: JSON-RPC framing round-trip, LSP↔CM converters.
- With a stub server (echo fixture): didOpen/didChange sync versions correctly, diagnostics render as lint marks, completion request/response round-trips.
- Server crash → auto-restart → document resync, status surfaced.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS15-1; parallel to WS15-4/5/7. Serialize against other cards touching `src/main/ipc/` + preload (file-overlap rule). Push → in-review. Context: [[spec-codemirror-editor]] §3.
