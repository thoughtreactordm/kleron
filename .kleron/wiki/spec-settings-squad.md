---
title: 'Spec: Squad settings'
created: '2026-11-30T23:59:00.000Z'
updated: '2026-11-30T23:59:00.000Z'
---
# Spec: Squad settings

**Status:** the three layout calls (SQ1, SQ3, SQ6) were decided on 2026-11-30. The other rows follow the locked settings specs and are open to change during mock review.
Related: [[spec-settings-collections]] (its audit marked the roster "delegated to `hub/SquadList.vue` (not audited)", which is how this tab was missed), [[spec-settings-inventories]] (IN1–IN6), [[spec-settings-routing]] (drill shell, RS6a/RS6b, RS14), [[spec-settings-providers]] (PR4 row pattern), [[spec-familiar-squad]] (what the squad is).

## Why

The Squad tab is where the settings overhaul started, and the WS45 cards still left it out. The 2026-11-30 audit found:
- **Two tabs for one feature.** The Familiar tab holds the master switch, close to tray and start at login. The Squad tab holds the roster, caps, pings, memory and the Discord connector. Both mount `SquadActivateModal`.
- **Hand-built lists.** The roster (`hub/SquadList.vue`) and memory (`SquadMemoryList.vue`) are hand-built `<ul>` lists inside cards. The roster has no error state: if the first load fails, skeletons stay forever (`squadStatus` swallows the failure).
- **One setting, three editors.** `familiar.squad.allowanceUsdPerWeek` is set in Caps, in the activate modal (`SquadMeet.vue`) and in `RaiseAllowancePopover`.
- **Search.** The roster, memory, Connection and Pairing hide under search with `v-show="!filter"`, whatever matched. Caps and pings use `vis()`.
- **Descriptions.** They come from three places: a `META` object, `descriptionOf`, and hard-coded strings in `SquadChatApp.vue` that don't match the metadata. `CAP_KEYS` and `PING_KEYS` are hand-written copies of the metadata group.
- **Connector.** Connection and Pairing show while the connector is off. Errors are hand-rolled `<p class="text-error">` instead of `UAlert`. Unpair doesn't confirm.
- **Stale copy.** The Familiar section promises "its GitHub token", which no control sets.

## Decisions

| # | Decision |
|---|----------|
| SQ1 | **One tab, "Squad".** The `familiar` and `squad` sections merge into `squad`. Every caller of the `familiar` section is re-pointed, including `usePanelCommands` and any palette entry or deep link. `familiar.enabled`, `familiar.closeToTray` and `familiar.startAtLogin` move over, along with the login-item `UAlert`s. `SquadActivateModal` is mounted once. The section description drops the GitHub token. |
| SQ2 | **Page order:** **Familiars** (the master switch, with the "Familiars are off" `UAlert` and its Activate action when off) · **Squad** (the roster, SQ3) · **Caps** · **Pings** · **Chat app** (one row, SQ6) · **Memory** (shared memory, SQ5) · **App** (close to tray, start at login). Everything below the master switch disables or hides when Familiars are off; pick one rule and use it for the whole tab. Group headings use `type-section-label` without `text-muted`, matching WS45-18. |
| SQ3 | **The roster is an `InventoryList` in drill mode,** like routing profiles and provider brands. Groups: **Built in**, then **Yours**. Each row shows the avatar, the name, the outcome line, and on the right a `StatusDot` with the real run-time state (working, needs you, stuck, idle, off), then the on/off `USwitch`, then `›`. At the cap, the switch stays disabled with its tooltip. Broken files stay in the list as `failed` rows reading "Won't load" with the error, and they drill into a page that shows the error and an Open file action. The list's add row is "New Familiar" (`SquadNewFamiliarModal`). "Restore removed built-ins" goes in the list header's `⋯`. The list shows a real error state with Retry when the first load fails, so `squadStatus` reports a failed first load instead of swallowing it. |
| SQ4 | **A Familiar's page** (breadcrumb "Squad › [avatar] Vivi", RS6a/RS6b). The header has the on/off switch and a `⋯` with Open thread, Reset to built-in (built-ins only, confirms) and Remove (confirms; user-made Familiars can't be restored). Sections: **Look** (`FamiliarAvatarPicker` inline, not in a modal) · **Domain** (the domain file's path and an Open in editor action, which closes Settings) · **Memory** (this Familiar's memories, SQ5). |
| SQ5 | **Memory is split by owner.** A Familiar's memories show on its page. The tab keeps **Memory** for the shared groups (About you, Space notes). Both are read-only `InventoryList`s with delete (IN1–IN6): each row has the type and scope badges and the "used …" label, and clicking a row opens the file in the editor. A single delete gets Undo where the file can be restored, otherwise a confirm (IN6). A failed load shows the list's error state, not a toast over an empty list. The at-cap count turns red, as it does today. |
| SQ6 | **The Discord chat app is one row** on the tab: a glyph, "Discord", and a `StatusDot` (Off / Connecting / Connected / Error) with the bot name or paired user as detail, then `›`. Its page (breadcrumb "Squad › Discord") holds: the **Chat app** switch (`familiar.connector.enabled`), then, only while it's on, the **Bot token** (`SecretInput`), **Connection** (status, Invite bot, errors as a `UAlert` with a Retry action), **Pairing** (pair / pending code with copy and countdown / paired with Send test and Unpair, which confirms) and **Answer asks**. Descriptions come from metadata (`label()` and `desc()`), and the hard-coded strings move into metadata. `familiar.connector.provider` stays hidden while Discord is the only provider. |
| SQ7 | **Caps and pings are generated from metadata,** with `vis()`, `label()` and `desc()` as other tabs do. `CAP_KEYS`, `PING_KEYS` and the `META` object go. Every number is a `UInputNumber` with its clamp; blank input resets to the default instead of being dropped silently. |
| SQ8 | **The weekly allowance has one owner, the Caps row.** The activate modal and `RaiseAllowancePopover` keep their inline editors, since both appear at the moment the allowance matters, but they write through the same setter and show the same label and clamp. |
| SQ9 | **Search follows RS14.** Nothing on the tab hides by hand. A match on a key on a Familiar's page or the Discord page shows the list with a note on that row, and clicking drills in with the field highlighted. `openSettingsAt({ section: 'squad', item })` opens a Familiar (by id) or `discord`, so HubSquadBox, Familiar tiles and the needs-you pings can deep-link to a Familiar's page. |

## Out of scope

- **The four hidden "kept for the squad" keys** (`familiar.keepAwake`, `catalogRefresh.enabled`, `linkPreviews.enabled`, `events.dailyCap`). `FamiliarHost` never starts (WS37-15), so their "nothing reads it" comments are accurate. They stay hidden until [[spec-familiar-squad]] §10.1 ports them.
- **The Notifications tab's Familiar entries.** They stay on Notifications; the Pings group keeps its one-line pointer there.

## Before this ships

- **A mock** (`npm run mock -- settings-squad`), built from the shared `InventoryList`, `StatusDot` and drill shell, reviewed before the roster card lands.
- **Which "off" rule** SQ2 uses (hide versus disable) is settled in the mock.
