---
taskId: 01M8QY1K5R203JSMBA8BG83TG5
title: 'Squad: roster as an InventoryList in drill mode, with a real error state'
status: backlog
priority: high
labels:
  - settings
  - squad
  - inventory
workstream: WS45
workstreamId: WS45-23
dependsOn:
  - 01M8QY1D1421EMFBE3RBTXQ7VW
order: 62
created: '2026-12-01T04:33:11.350Z'
updated: '2026-12-01T04:33:11.350Z'
---
Implements [[spec-settings-squad]] **SQ3**.

**Start with the mock.** Build `npm run mock -- settings-squad` (local, not committed) from the real `InventoryList`, `StatusDot` and `SettingsDrill` shell: the tab, the roster, a Familiar page and the Discord page. Call `kleron_task_blocked` for review before implementing; the review also settles SQ2's hide-versus-disable rule.

**Scope**
- Replace the hand-built `<ul>` in `hub/SquadList.vue` with `InventoryList` in drill mode. Groups: Built in, Yours. Row: avatar, name, outcome line, right-aligned `StatusDot` (real run-time state: working / needs you / stuck / idle / off), `USwitch` (disabled at the cap with its tooltip), `›`.
- Broken files: `failed` rows "Won't load" that drill into a page with the error and Open file.
- Add row "New Familiar" (`SquadNewFamiliarModal`). "Restore removed built-ins" in the list header's `⋯`.
- Error state with Retry on a failed first load: `squadStatus` must report it instead of swallowing it and leaving skeletons forever.
- Check whether the Hub still uses `SquadList.vue`. Keep one roster component; don't fork it.
- The drill target can be a placeholder page until the Familiar page card lands.

**Done when:** the roster matches the mock, a failed first load shows the error state, and the on/off and cap behaviour is unchanged. Lint, typecheck and tests pass.
