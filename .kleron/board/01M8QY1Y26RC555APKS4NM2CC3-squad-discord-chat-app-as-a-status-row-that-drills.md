---
taskId: 01M8QY1Y26RC555APKS4NM2CC3
title: 'Squad: Discord chat app as a status row that drills into its own page'
status: backlog
priority: medium
labels:
  - settings
  - squad
  - connectors
workstream: WS45
workstreamId: WS45-25
dependsOn:
  - 01M8QY1K5R203JSMBA8BG83TG5
order: 64
created: '2026-12-01T04:33:22.500Z'
updated: '2026-12-01T04:33:22.500Z'
---
Implements [[spec-settings-squad]] **SQ6**.

**Scope**
- The tab shows one "Discord" row: glyph, name, `StatusDot` (Off / Connecting / Connected / Error) with the bot name or paired user as detail, then `›`. Reuse the drill shell and the roster's list pattern; don't build a one-off.
- Its page (breadcrumb "Squad › Discord"): the **Chat app** switch (`familiar.connector.enabled`), then, only while it's on: **Bot token** (`SecretInput`), **Connection** (status, Invite bot, errors as `UAlert` with Retry), **Pairing** (pair / pending code with copy and countdown / paired with Send test and Unpair, which now confirms), **Answer asks**.
- Descriptions from metadata via `label()` and `desc()`. Move the hard-coded strings in `SquadChatApp.vue` into metadata and reconcile the token description. Answer asks refreshes status after saving, like the switch does.
- `familiar.connector.provider` stays hidden.

**Done when:** connector rows only show while it's on, no hard-coded descriptions remain, and pairing works end to end as before. Lint, typecheck and tests pass.
