---
taskId: 01KYMQD7XFP8DZV1F5118RK0CD
title: 'Settings UI: Language Servers panel (catalog + add your own)'
status: in-progress
priority: medium
labels:
  - editor
  - renderer
  - codemirror
  - lsp
  - settings
workstream: WS15
workstreamId: WS15-15
dependsOn:
  - 01KYMQCHX5S57E12XHHPZF9N5G
  - 01KYMQBTN0PGF6PJNSP0M2BKPT
effort: medium
order: 0
created: '2026-07-28T16:02:31.470Z'
updated: '2026-08-21T01:10:20.948Z'
---
**Agent:** _tbd_ (effort: medium) · Tier 2 — make the whole thing discoverable instead of a file you have to know exists.

**Goal:** Settings → Editor → Language Servers shows every server Kleron knows about, whether it was found on this machine, and how to get it — plus an "Add server" flow that writes a valid entry to the global `lsp.json` without the user hand-editing JSON.

### Scope
- New section in `src/renderer/src/components/settings/SettingsEditor.vue` (or its own `SettingsLanguageServers.vue` if the editor tab is already long — prefer extraction). Built on Nuxt UI semantic components, no `<style scoped>` slop ([[nuxt-ui-no-scoped-css]]).
- **Server table**, one row per registry entry, sourced from the `lsp:languages` / registry-snapshot channel added in WS15-11 (add a fuller `lsp:registry` invoke if the language map alone is too thin):
  - name + resolved binary path, or the `unavailableReason` when missing
  - status badge: running / idle / not installed / disabled / config error
  - source badge: builtin · catalog · global config · project config
  - languages served
  - enable/disable toggle writing `editor.lsp.disabled`
- **Install hint** for a not-found catalog server: show the canonical command as *copyable text* (`go install golang.org/x/tools/gopls@latest`, `npm i -g intelephense`, `rustup component add rust-analyzer`). Do **not** execute it — no installer in this card, deliberately. Tier 3 (managed binary download, the `WhisperModelInstaller.ts` pattern) stays out of scope and off the roadmap for now.
- **Add server** dialog: id, command, args, extensions, root markers → validated against the WS15-13 schema and appended to `~/.config/kleron/lsp.json`. Round-trip through the same validator the loader uses so the UI cannot write a file the loader rejects.
- **Reveal the files**: buttons to open `~/.config/kleron/lsp.json` and `.kleron/lsp.json` in the editor — settings.json already has this path, and `codemirror-json-schema` from WS15-9 can validate them if the generated schema is wired up (nice-to-have, note it if it doesn't fall out cheaply).
- Standing policy: settings search entries in `useSettingsSearch` + a command palette entry ("Language Servers: …") alongside the UI.

### Verify
- Every registry source (builtin / catalog / global / project) renders with the right badge and the right precedence when two layers define one id.
- Disable a running server from the UI → its sessions dispose, the editor status updates, no restart.
- Add a server through the dialog → file written, watcher fires, server appears as running against a matching file, all without a restart.
- Not-installed catalog server shows a copyable install command; nothing is executed.
- Deliberately break the project `lsp.json` by hand → the row shows a config error with the parse message, other servers unaffected.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS15-13 and WS15-14. Last card in the BYO-LSP set. Verify in the GUI from the main checkout, not a worktree ([[runs-app-from-main-checkout]]). Branch `ws15/lsp-settings-ui`. Push → in-review. Context: [[spec-codemirror-editor]].
