---
taskId: 01M8QD13DF60SVGRG28XJZZVFS
title: >-
  Routing: decision transports move from Delegation, as an ordered list under
  Profiles
status: in-review
priority: medium
labels:
  - settings
  - routing
  - delegate
workstream: WS45
workstreamId: WS45-15
dependsOn:
  - 01M8QD0TENDPEADV0T1Z3CQ576
order: 8
created: '2026-11-30T23:35:49.422Z'
updated: '2026-12-01T02:25:23.527Z'
---
Implements `spec-settings-routing` **RS12**.

**Scope**
- Move the decision transports from `SettingsDelegation.vue` to the Routing tab, under Profiles. They become the second ordered list, reusing the drag and `⋯` menu from WS45-13. Each row has a switch, a Test button and a `⋯` menu, and rows can be dragged.
- Delegation keeps on/off, shell, allowlist, budgets and the preview tool.
- Leave room on the TypeSafe transport row for its key field. The key itself moves in WS45-18 (PR10).
- Update `metadata.ts` section mapping and any navigation targets or search entries that point at the old location.

**Done when:** transports can be reordered, toggled and tested from Routing and nothing about them is left on Delegation. Lint, typecheck and tests pass.
