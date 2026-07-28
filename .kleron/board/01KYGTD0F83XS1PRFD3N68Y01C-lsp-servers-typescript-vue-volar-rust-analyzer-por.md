---
taskId: 01KYGTD0F83XS1PRFD3N68Y01C
title: 'LSP servers: TypeScript + Vue (Volar) + rust-analyzer port'
status: in-review
priority: high
labels:
  - editor
  - renderer
  - codemirror
  - lsp
  - main
workstream: WS15
workstreamId: WS15-8
dependsOn:
  - 01KYGTC5PGSEGXNBHVH1M9EBE4
effort: high
order: 5
created: '2026-07-27T03:37:51.847Z'
updated: '2026-07-28T01:02:42.084Z'
---
**Agent:** _tbd_ (effort: high) · three real servers on the unified client; the bespoke rust path dies.

**Goal:** typescript-language-server, vue-language-server (Volar), and rust-analyzer all run through the WS15-6 manager. Opening the Kleron repo gives real cross-file TS + Vue SFC intelligence — something Monaco never had.

### Scope
- Deps: `typescript-language-server`, `typescript`, `@vue/language-server` as Kleron dependencies; spawn via Electron's node (`process.execPath` + ELECTRON_RUN_AS_NODE or bundled node resolution). Prefer the project's own `typescript` when the workspace has one, fall back to bundled.
- Server configs in `LanguageServerService`: TS (ts/js/tsx/jsx), Volar (vue — hybrid mode wiring so Volar and TS coordinate on .vue/.ts cross-imports; this is the fussy part, spec §6), rust-analyzer (reuse existing binary discovery from the current rust integration).
- Port rust-analyzer onto the unified client: delete the bespoke providers in `src/renderer/src/monaco/rustLanguage.ts` and the dedicated IPC handlers it used (`rustCompletion`, `rustHover`, etc.) once parity is verified.
- Per-language toggles `editor.lsp.typescript` / `.vue` / `.rust` live (schema + SettingsEditor UI + palette, standing policy). Graceful degradation when a server binary is missing (status in editor, no errors).
- JSON/CSS/HTML explicitly stay syntax + local completions (spec decision — no server zoo).

### Verify
- Open Kleron repo: `.ts` dot-completion/hover/go-to-def cross-file; `.vue` SFC template + script intelligence including imports from `.ts`; diagnostics live-update on edit.
- Rust project: parity with the old bespoke bridge (completions, hover, def, references, symbols, diagnostics).
- Toggles disable/enable per language without restart; missing-binary case degrades cleanly.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS15-6. Push → in-review. Context: [[spec-codemirror-editor]] §2 LSP lineup.
