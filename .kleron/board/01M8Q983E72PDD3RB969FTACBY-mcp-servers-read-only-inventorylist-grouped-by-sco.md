---
taskId: 01M8Q983E72PDD3RB969FTACBY
title: 'MCP servers: read-only InventoryList grouped by scope, details on expand'
status: in-review
priority: medium
labels:
  - settings
  - mcp
  - inventory
workstream: WS45
workstreamId: WS45-7
dependsOn:
  - 01M8Q53CQE36KESQF8BSK5XE02
  - 01M8Q53MYA7VTBZC8TDF8VHZSC
order: 0
created: '2026-11-30T22:29:44.518Z'
updated: '2026-11-30T22:56:02.928Z'
---
Spec: [[spec-settings-inventories]] IN1–IN5, § MCP servers. Branch `ws45/mcp-inventory` off `ws45/integration`.

Today (`SettingsAgentBridge.vue` / `SettingsMcpLibrary.vue`): one UCard per server, a dashed-box empty state, and a hand-written warning box instead of `UAlert`.

- **Groups by scope**: "This project", then "Your account".
- **Rows** (IN2/IN3): transport icon (globe for http/sse, terminal for stdio; no dot), name, client badge, a "Disabled" badge when the client has turned it off, transport in mono on the right. **Read-only: no `⋯`, no switch.**
- **Expand** shows a read-only details list: URL or command (with copy), env var **names** as chips (never values), and the defining file.
- **Notices**: config-read warnings become `UAlert`s in the notices slot. The "configured, not connected" footer becomes the list description.
- **Refresh** tooltip "Re-read config" (IN5). **Empty**: `UEmpty` with a "Copy `claude mcp add`" action. Load failure: error `UAlert` with Retry (IN4).
- Register row ids with item navigation so search and deep links open a server.

Done when: both scopes list correctly against a real `.mcp.json` plus account config, details expand with working copy, warnings show as alerts, and the old card/dashed-box markup is gone. lint + typecheck + tests pass.
