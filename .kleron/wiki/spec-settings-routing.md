---
title: 'Spec: Routing settings'
created: '2026-11-30T21:07:55.000Z'
updated: '2026-11-30T21:07:55.000Z'
---
# Spec: Routing settings

**Status:** locked, 2026-11-30. Not carded yet.
Mock: `scripts/mocks/routing-settings/` (kept local, not committed). Build it with `npm run mock -- routing-settings [detail]`.
Background: [[spec-settings-collections]]. Routing is the first test of the "collection editor" pattern.

## Locked decisions

| # | Decision |
|---|----------|
| RS1 | **The page is arranged by scope:** the Smart routing on/off switch first, then the Profiles list. The read-only routing policy table is removed. |
| RS2 | **Budgets move to the Delegation tab.** `sessionBudgetUsd`, `dailyBudgetUsd` and `exposePreviewTool` belong to the Delegator as a whole, so the "All Profiles" section is removed from Routing. |
| RS3 | **Profiles use drill-down, not side by side.** The list fills the page, and opening a profile replaces it, with a "Profiles" back link. This fits the slideover's 920 px width and the small number of profiles. |
| RS4 | **The profile list is a `UTable`** with no header row and clickable rows. Each row has: a star for the default, the name with a Default badge and the description, four count badges for models per tier, a warning count for ladder problems, and a chevron. |
| RS5 | **The star sets the default.** It replaces the `activeProfile` dropdown and the profile tabs. Ollama's default model already uses the same idiom. |
| RS6 | **Header and identity (amended 2026-11-30).** The header row holds the breadcrumb (RS6a), a "Make default" button or Default badge, and a `⋯` `UDropdownMenu` with Duplicate and Delete (Delete keeps its confirmation modal). The name and description are **ordinary settings rows** at the top of the page (`UFormField` + `UInput` / `UTextarea`), styled like every other setting. The Name row shows the empty-name and duplicate-name errors through the `UFormField` `error` prop. The name is not edited in the header. |
| RS6a | **A breadcrumb replaces the page title (amended 2026-11-30).** The detail view's title is a `UBreadcrumb` reading "Smart Routing › {name}", in the page-title style and in the same spot as the list's title. The section crumb is a `ULink as="button" raw` back to the list (a `UButton` would override the font size). The name crumb is **read-only** and updates live from the Name row, showing "Untitled profile" when the name is empty. This replaces the separate "‹ Profiles" back link. Both items use custom item slots, because `UBreadcrumb` renders an item without `to` as a plain span. |
| RS6b | **Drill-down motion (amended 2026-11-30).** The switch between views is a direction-aware `<Transition mode="out-in">`. Going in, the list slides out to the left and the profile slides in from the right; going back reverses it (about 200 ms in, 150 ms out). Under `motion-reduce` it only fades. The scroll position resets to the top after the leave. When you come back, the row you opened glows briefly (`bg-primary/10`, fading out over about 700 ms) so you can see where you were. Hovering a list row moves its chevron slightly to the right, hinting that the row opens. |
| RS7 | **The order inside a profile:** tier ladder, then Try a route, then Escalation (confidence threshold, escalate on failure, delegate floor), then Locality and cost (prefer local, local models for Familiar runs, peer cap). |
| RS8 | **The tier ladder is one card grouped by tier,** replacing the four separate boxes. Each tier header has its badge, a hint and an "Add" `USelectMenu` grouped by brand. You can drag within a tier and between tiers. Each row's `⋯` menu covers Move up, Move down, Move to tier and Remove, which is also the keyboard path. |
| RS9 | **Ladder rows only show problems:** a "not runnable" badge (with the reason) or a "no tools" badge. Capabilities, context size and price go in an info tooltip. Problems are shown on their own rows, and the separate "Ladder problems" alert is removed. |
| RS10 | **Try a route** replaces the policy table. You pick a task class, a complexity from 1 to 5, and optionally "Profiler unsure". It shows each step it took and which floor or rule applied, the model it picks, and the fallback on failure. It reflects edits to the profile live. |
| RS11 | Recheck and "Suggest from catalog" stay in the ladder header, and Suggest still confirms before replacing the ladder. |

## Prerequisite (do first)

> **Amended 2026-11-30:** the `:first-child` selector below still catches an icon-less `UAlert`. Use `[data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])`, which was checked in `scripts/mocks/settings-inventories/FixedSettingsSection.vue`. See [[spec-settings-inventories]] § RS0 correction.

**RS0: limit `SettingsSection`'s row styling to `UFormField`.** `SettingsSection.vue` turns every `[data-slot='root']:has(> [data-slot='wrapper'])` on the page into a striped two-column settings row. `UCheckbox` (and probably other controls with a label, such as `URadioGroup`) has the same parts, so a checkbox inside a card gets turned into a full-width row. That is why the mock's Try a route uses a toggle button instead of a checkbox.

- **Why "direct children only" won't work:** Wiki and Prose wrap every row in a `UCard`, and other tabs wrap groups in `v-show` divs, so real settings rows are nested too.
- **The fix, checked against the rendered DOM:** a `UFormField` root's **first** child is the label wrapper (`data-slot="wrapper"`), and the root carries `data-orientation`. `UCheckbox` and `USwitch` roots start with `data-slot="container"`, and their wrapper comes after it. So every row selector in `SettingsSection.vue` changes from `:has(> [data-slot='wrapper'])` / `> [data-slot='wrapper']` to `:has(> [data-slot='wrapper']:first-child)` / `> [data-slot='wrapper']:first-child`. That includes the label-bold and description-size rules, which would otherwise also style a checkbox's label.
- **Fields that need to opt out:** if a collection row ever needs a compact `UFormField` that isn't a settings row, add a `.settings-row-plain` opt-out alongside the existing `.settings-row-stacked` opt-in. Don't add it until something needs it.
- **Check the result:** screenshot every tab before and after with the headless harness. The only expected difference is checkboxes, switches and radio groups nested inside cards. Then change Try a route back to a `UCheckbox` for "Profiler unsure".

## Settled 2026-11-30 (round 2)

| # | Decision |
|---|----------|
| RS12 | **Decision transports move from Delegation to Routing.** They become a section on the Routing page under Profiles, as the second use of the ordered-list building block: a switch, a Test button and a `⋯` menu per row, plus drag. Delegation keeps only Delegator settings: on/off, shell, allowlist, budgets and the preview tool. |
| RS13 | **Strong tier colour changes to `error` (red)** in `src/renderer/src/utils/delegateTier.ts`. This applies app-wide, including job badges. |
| RS14 | **Search shows matches per profile.** A match on a profile-level key shows the Routing list with a note on each matching profile (for example "Peer cap: on"). Clicking it drills into that profile and scrolls to the row, using the existing anchor mechanism. |
| RS15 | **Profiles stay editable when routing is off.** There is no dimming or locking. A small note says profiles have no effect while Smart routing is off, so you can build a ladder before turning routing on. |
| RS16 | **Drag uses native HTML5 drag and drop,** as the Hub spaces column, terminal tabs and code tabs already do. No new dependency. |

Defaults, not escalated:
- **Save model:** instant, as every other tab does. An invalid name (empty or duplicate) still saves, but the Name row shows the error and the list row shows a warning.
- **New profile:** creates "New profile", drills into it, and focuses the Name input with the text selected.
- **Deleting the open profile:** goes back to the list. If it was the default, the first remaining profile becomes the default, and a toast says so.
- **Try a route** does not simulate the peer cap or Familiar runs (it would need a "called from" input). Its footer notes that these aren't simulated.

## Before this ships

- **Try a route must use the real router,** not the mock's approximation. Expose the pure route decision as a function in `@shared/delegate/route` (or an IPC wrapper around what `kleron_delegate_route` uses), so the preview can never drift from what the router actually does.
- **The router depends on the Delegator.** Keep the "The Delegator is off" alert with its "Open Delegation" action.
- **The Delegation tab takes the budgets and preview tool** (RS2), with their metadata, `vis()` and tier badges carried over.
- **Moved keys stay findable.** The budget, preview-tool and transport keys moving between tabs need their `SETTINGS_METADATA` section updated so search lands on the right tab.

## Issues found along the way (outside this scope)

- **`SettingsSection`'s `:deep([data-slot=root])` row CSS leaks into nested Nuxt UI form controls** (it broke a `UCheckbox` inside a card). Scope it before building the shared collection components.

## What carries over to other tabs

Routing proves the **collection editor** pattern: a `UTable` list with a star for the default and a summary on each row, drill-down into the item, a header with identity and a `⋯` menu, and the item's own sections below. The next candidates are build configs (Preview), custom timers (Wellbeing), user language servers, and Familiars. The ladder's grouped, draggable list with a `⋯` menu per row is the **ordered list** building block, and decision transports are next for it.
