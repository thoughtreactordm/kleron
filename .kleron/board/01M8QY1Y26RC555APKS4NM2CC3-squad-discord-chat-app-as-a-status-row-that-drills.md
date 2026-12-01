---
taskId: 01M8QY1Y26RC555APKS4NM2CC3
title: 'Squad: Discord chat app as a status row that drills into its own page'
status: in-review
priority: medium
labels:
  - settings
  - squad
  - connectors
workstream: WS45
workstreamId: WS45-25
dependsOn:
  - 01M8QY1K5R203JSMBA8BG83TG5
order: 10
created: '2026-12-01T04:33:22.500Z'
updated: '2026-12-01T05:05:17.803Z'
---
Implements [[spec-settings-squad]] **SQ6**, plus SQ9 for the Discord page.

**Scope**
- The tab shows one "Discord" row: glyph, name, a `StatusDot` (Off / Connecting / Connected / Error) with the bot name or paired user as detail, then `›`. Reuse the drill shell and the roster's list pattern; don't build a one-off.
- Its page has the breadcrumb "Squad › Discord" and holds:
  - the **Chat app** switch (`familiar.connector.enabled`);
  - then, only while it's on: **Bot token** (`SecretInput`), **Connection** (status, Invite bot, errors as a `UAlert` with Retry), **Pairing** (pair / pending code with copy and countdown / paired with Send test and Unpair, which now confirms) and **Answer asks**.
- Descriptions come from metadata via `label()` and `desc()`. Move the hard-coded strings in `SquadChatApp.vue` into metadata and reconcile the token description. Answer asks refreshes status after saving, as the switch does.
- `familiar.connector.provider` stays hidden.
- Search and links (SQ9): remove `v-show="!filter"` from Connection and Pairing. A match on any Discord key ("pair", "token") puts a note on the Discord row, and clicking drills in. `openSettingsAt({ section: 'squad', item: 'discord' })` opens the page. Add a test for each to `useSettingsSearch.test.ts` / `useSettingsItems.test.ts`.

**Done when:** the connector rows show only while it's on, no hard-coded descriptions remain, searching "pair" never blanks the group, and pairing works end to end as before. Lint, typecheck and tests pass.
