---
taskId: 01M8QY1K5R203JSMBA8BG83TG5
title: 'Squad: roster as a drill list with a page per Familiar (mock first)'
status: in-review
priority: high
labels:
  - settings
  - squad
  - inventory
workstream: WS45
workstreamId: WS45-23
dependsOn:
  - 01M8QY18HB84MATQTWQ64PVGH6
order: 12
created: '2026-12-01T04:33:11.350Z'
updated: '2026-12-01T05:22:06.825Z'
---
Implements [[spec-settings-squad]] **SQ3, SQ4, SQ5**, plus SQ9 for the roster and Familiar pages.

**Start with the mock.** Build `npm run mock -- settings-squad` (kept local, not committed) from the real `InventoryList`, `StatusDot` and `SettingsDrill` shell. It covers the tab, the roster, a Familiar page and the Discord page. Call `kleron_task_blocked` for review before implementing; the review also settles SQ2's hide-versus-disable rule.

**Roster (SQ3)**
- Replace the hand-built `<ul>` in `hub/SquadList.vue` with `InventoryList` in drill mode. Groups: Built in, Yours.
- Row: avatar, name, outcome line, then on the right a `StatusDot` (real run-time state: working / needs you / stuck / idle / off), a `USwitch` (disabled at the cap, with its tooltip) and `›`.
- Broken files are `failed` rows reading "Won't load"; they drill into a page with the error and an Open file action.
- Add row "New Familiar" (`SquadNewFamiliarModal`). "Restore removed built-ins" goes in the list header's `⋯`.
- On a failed first load, show an error state with Retry: `squadStatus` must report the failure instead of swallowing it and leaving skeletons forever.
- Check whether the Hub still uses `SquadList.vue`. Keep one roster component; don't fork it.

**Familiar page (SQ4)**
- Breadcrumb "Squad › [avatar] Name", with the RS6a/RS6b slide.
- Header: on/off switch, then a `⋯` with Open thread, Reset to built-in (built-ins only, confirms) and Remove (confirms; user-made Familiars can't be restored).
- Sections: **Look** (`FamiliarAvatarPicker` inline; the look modal goes) · **Domain** (path plus Open in editor, which closes Settings).

**Memory (SQ5)**
- Don't rebuild the memory lists; they're moving to their own Hub surface. `SquadMemoryList.vue` stays as it is. The one fix: a failed load shows an error state in place, not a toast over an empty list.

**Search and links (SQ9)**
- Remove `v-show="!filter"` from the roster and memory blocks.
- A match on a key on a Familiar's page puts a note on that row, and clicking drills in. Follow the `SettingsProviders.vue` / `itemsMatching` pattern.
- `openSettingsAt({ section: 'squad', item: <familiarId> })` opens that page. Point HubSquadBox, the Familiar tiles and the needs-you pings at it wherever they open the plain tab.

**Done when:** the roster matches the reviewed mock, every action from the old row menu works from the Familiar page, failed loads are visible, and deep links open the right Familiar. Lint, typecheck and tests pass.
