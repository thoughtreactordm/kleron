---
taskId: 01M8Q98TFJHQQT4Q1SCEF58ZCQ
title: >-
  Language servers: inventory with status dots, inline editor for your own
  servers (edit/remove IPC)
status: in-review
priority: medium
labels:
  - settings
  - lsp
  - inventory
  - ipc
workstream: WS45
workstreamId: WS45-10
dependsOn:
  - 01M8Q53CQE36KESQF8BSK5XE02
  - 01M8Q53MYA7VTBZC8TDF8VHZSC
order: 3
created: '2026-11-30T22:30:08.113Z'
updated: '2026-11-30T23:27:33.458Z'
---
Spec: [[spec-settings-inventories]] IN1–IN6, § Language servers. Branch `ws45/lsp-inventory` off `ws45/integration`. Last of the inventories: it is the largest and adds IPC.

Today `SettingsLanguageServers.vue` + `LanguageServerList.vue` / `LanguageServerRow.vue`: a UCard per server, a collapsed "Not installed" section, a **modal add**, and **no edit or delete** once a server is added.

- **Main + preload**: add `lspUpdateUserServer` and `lspRemoveUserServer` next to `lspAddUserServer`, writing global or project `lsp.json` through the same validation. Removal must be restorable for Undo. Reattach through the WS15-11 registry seam (runtime dispose/reattach).
- **Toolbar**: "Add server", then `⋯` (Open global lsp.json, Open project lsp.json). Config errors: `UAlert` with "Open file" in the notices slot.
- **Groups**: Installed, then Not installed (collapsible). Filter by id and language.
- **Rows**: `StatusDot` (running → `ok`, starting → `busy`, idle → `idle`, not installed → `attention`, disabled → `off`), id, source badge (Built-in, Catalog, Your lsp.json, Project lsp.json), languages. Controls: the run switch (absent when not installed) and `⋯` (Copy install command; Remove for your own servers, **Undo toast**, IN6).
- **Built-in/catalog rows expand read-only**: command or "not found on PATH", install command with copy, notes, how to override.
- **Your own servers expand into `LspEditor.vue`** with Save/Cancel: the one allowed exception to instant save, because lsp.json is validated as a whole. Args, extensions, language ids and root markers use `UInputTags`. Validation errors show in an alert in the panel; Save stays disabled until something changes.
- **"Add server" adds a draft row** expanded in edit mode; Cancel removes the draft. **Delete the Add modal.**

Done when: add, edit, remove + undo work for both global and project lsp.json and the running editor picks up the change, status dots track a real server starting and stopping, and the modal is gone. lint + typecheck + tests pass (with main-process tests for update/remove).
