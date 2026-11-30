---
title: 'Spec: Small settings collections (Preview, Wellbeing)'
created: '2026-11-30T21:07:55.000Z'
updated: '2026-11-30T21:07:55.000Z'
---
# Spec: Small settings collections (Preview, Wellbeing)

**Status:** locked, 2026-11-30. Not carded yet.
Mock: `scripts/mocks/settings-collections/` (kept local, not committed). `npm run mock -- settings-collections [preview-open | wellbeing | wellbeing-open]`; the sidebar switches between the two tabs.
Related: [[spec-settings-routing]] (the drill-down pattern for large items, and the RS0 prerequisite), [[spec-settings-collections]].

## The shared pattern

| # | Decision |
|---|----------|
| SC1 | **Small items expand in place; large items drill down.** Rows look like Routing's list: a `UTable` with no header, a leading control, the name, a right-aligned summary and a chevron. The chevron shows the behaviour: `›` drills down, `⌄` expands and flips when open. **Rule:** drill down when an item has sections of its own or needs room (Routing profiles). Expand when it is a few fields (build configs, timers). |
| SC2 | **`ExpandList` is the shared component** (`scripts/mocks/settings-collections/ExpandList.vue` is its first draft). It takes `data` and `columns`, and passes cell slots through. A `#panel` slot holds the editor. It adds the chevron column, allows one row open at a time, fades and slides the panel in (fade only under reduced motion), and exposes `open(id)` / `close()`. Clicks inside the panel don't toggle the row. |
| SC3 | **Inside a panel the fields are ordinary `UFormField` settings rows.** Long text inputs (command, working directory, message) use `settings-row-stacked`. Short ones stay inline. Actions sit in a right-aligned footer row: Duplicate and Delete, plus item-specific actions such as Preview reminder. |
| SC4 | **Deleting a small item removes it straight away and shows an Undo toast** (`useToast` with an `Undo` action that restores it at the same position). Heavy items (Routing profiles, anything with history) keep the confirmation modal. The rule: if Undo can fully restore the item, use Undo; otherwise confirm. **Bulk actions that reach many values or items at once (Reset all, Revert all, clear-everything) confirm even when they could be undone** (refined 2026-11-30 in the override-rows review). |
| SC5 | **Adding an item appends it and expands it,** so you edit it right away. When a limit is reached, the Add button is disabled and a tooltip gives the limit. |
| SC6 | **A per-row on/off control goes in the leading column** (a timer's switch). A per-row "this is the one" choice uses the star, as in Routing (the active build config). Both use `@click.stop` so they don't toggle the row. |

## Preview tab

| # | Decision |
|---|----------|
| PV1 | **Settings are ordered by scope.** Global settings first (target folder, start on project open, default zoom, then Inspection). Then **Build configs**, with a project badge (`[folder] kleron`) and the description "Saved for this project only." |
| PV2 | **The "Active Config" dropdown is removed.** The star on a row marks the config Preview runs. |
| PV3 | **The active config is tracked by id, not by name.** Today `activeConfig` stores a name, so renaming the active config silently makes the first one active. This needs an `id` on `PreviewBuildConfig`, with a migration that assigns ids to existing per-folder JSON files and maps `activeConfig` to the matching id. |
| PV4 | **Each row shows:** star, name (with a warning icon on a name error), and a right-aligned summary: the command in mono (truncated), a cwd badge if set, and an "N env" badge if there are variables. |
| PV5 | **The expanded panel has:** Name (inline, with empty and duplicate errors), Command (stacked, mono), Working directory (stacked, mono, placeholder "(project root)"), and **Environment** (new). Footer: Duplicate, then Delete, which is disabled with a tooltip when only one config is left. |
| PV6 | **Environment editor:** key = value rows. Keys are mono and upper-case. Values are masked when the key matches `KEY|TOKEN|SECRET|PASSWORD|PASS`, with a show/hide eye button. Each row has a remove ✕, and there is an "Add variable" button. It writes the existing `env?: Record<string,string>` field. Empty keys are dropped on save. |
| PV7 | **"Open a project" appears once.** When there is no project, the Build configs section shows one empty state in place of the list. The other two copies of the message go away. |

## Wellbeing tab

| # | Decision |
|---|----------|
| WB1 | **One Timers list:** the 4 built-in timers followed by up to 5 custom ones. It replaces the four preset sections with dividers and the custom cards. |
| WB2 | **Each row shows:** on/off switch, a colour dot (custom only), the name, a `Built-in` badge (built-in only), a lock icon if the timer locks the app, and a summary ("every 45 min" / "after 8 h today"). Rows that are off show their name muted. |
| WB3 | **Built-in panel:** a one-line description of what the timer does, then Every (or After, for extreme usage) and Lock the app. You can't rename or delete a built-in timer. |
| WB4 | **Custom panel:** Name, Message (stacked), Colour (`USelect` with colour-dot leading slots), Every, and Lock the app. Footer: Preview reminder, then Delete (with Undo). |
| WB5 | **Intervals use `UInputNumber`** with each timer's existing min, max and step, not sliders. A slider over 1–480 can't land on an exact value. The description states the range. |
| WB6 | **"Preview reminder"** fires the reminder the way it will look (as a toast in the mock; the real one should use the actual reminder surface), so you can check the colour and message. |
| WB7 | **The master switch stays on top,** and when it's off the list stays editable, matching Routing's RS15. A neutral `UAlert` reads "Reminders are off — timers keep their settings but won't fire". The old 40% opacity and blocked clicks go away. |
| WB8 | **Storage is unchanged.** Presets keep their `wellbeing.<preset>.*` keys and custom timers keep `wellbeing.dynamicTimers`. The single list is purely a view over both. The "5" in the template moves to `MAX_DYNAMIC_TIMERS`. |

## Before this ships

- **The shared `ExpandList` component lands first,** together with Routing's drill-down list. Both share the row look (one `UTable` `ui` preset).
- **Search:** a match on a key inside a row (for example `wellbeing.posture.intervalMinutes`) should expand that row, the same idea as Routing's RS14.
- **Hidden rows drop out of search:** the panel's fields only render when the row is open, so search has to rely on metadata, not on the fields being in the page.
- **Preview "Open a project"** state, and `hasProject` false while the store loads: show a skeleton, not the empty state.

## Settled at lock

- **Keep the `Built-in` badges** on the four preset timers (approved as mocked).
- **No Duplicate for timers.** Custom timers are capped at 5 and only take a few fields. Build configs keep Duplicate.
