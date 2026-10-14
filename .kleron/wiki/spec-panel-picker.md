---
title: Panel Picker Overhaul
created: '2026-09-23T17:15:25.163Z'
updated: '2026-09-23T17:15:25.163Z'
---
# Panel Picker Overhaul

> **Status:** design drafted 2026-09-23, carded under **WS9 — Layout & Panels** (branch tag `ws9/<slug>`).
> Context: [[panel-widgets-api-design]] (where Widget entries come from) · WS11 model picker (`AgentSelector.vue`, the pattern this mirrors) · WS17 (chat-zone role, multi-instance chats).

**One line:** replace the "+" `UDropdownMenu` on every Dockview group header with a searchable, keyboard-first `UPopover` + `UCommandPalette` picker, modelled on the model selector. Entries are grouped **Editors → Panels → Widgets**, numbered **1–9** for single-key picking, and the picker gets a global shortcut.

---

## Today (baseline)

`src/renderer/src/components/layout/PanelTabAdd.vue` builds a 4-group `UDropdownMenu`:

1. **Closed panels.** Every `PANEL_METADATA` entry whose base id isn't docked, excluding `chat` and `internal` entries.
2. **Dynamic wellbeing timers** that are enabled and not docked.
3. **Panel widgets** that are enabled, have a panel surface and aren't docked.
4. **Multi-instance "New X Panel"** entries. These always show, but sit last.

Problems:
- **No search or keyboard path.** You have to open the menu with the mouse and then scan it.
- **The most-used entries are at the bottom.** Once a layout is set up, most additions are new instances (another terminal, chat or editor), and those are last in the list.
- **Duplicate entries.** Group 1 also lists multi-instance kinds (`terminal`, `editor`, `wiki`, `media`, `artifact`) while their base id is closed. The menu then shows both "Editor" and "New Editor Panel", and they do different things (`addPanelSplit` vs `addInstancePanel`).
- **Unstable order.** Singletons appear and disappear as they open and close, so an entry's position shifts, which rules out muscle memory.
- **New Chat ignores the group.** "New Chat Panel" calls `openConversationPanel(id)` with no reference, so it lands in the center column rather than the group whose "+" was clicked.
- **Unlabelled groups.** The groups are separated by dividers but have no headings, so nothing tells you what kind of thing each entry is.

## Taxonomy

| Group | Definition | Source | Selecting does |
|---|---|---|---|
| **Editors** | Multi-instance kinds (`PanelMeta.multiInstance && !internal`) | `PANEL_METADATA` | Always spawns a **new instance** in this group |
| **Panels** | Single-instance kinds (`!multiInstance && !internal`), plus enabled wellbeing dynamic timers | `PANEL_METADATA` + `wellbeing.dynamicTimers` | Opens it in this group. If it's already docked elsewhere, **moves it here** (D5) |
| **Widgets** | Enabled widgets with a panel surface | `widgetStore.activeWidgets` | Opens it in this group, or moves it here if docked |

Category is **derived** from existing metadata (`multiInstance`), not stored in a new `category` flag. That keeps a single source of truth. Note that `PanelMeta.singleton` is legacy and inconsistent (for example, `chat` sets both `singleton` and `multiInstance`), so it plays no part here.

"Editors" is VS Code's term for tab-able document instances. The heading does collide slightly with the code **Editor** panel ("New Editor" under "Editors"), but in practice it reads fine.

## Decision ledger

- **D1 — Mirror the model selector's structure, minus the rail.** Use `UPopover` → `UCommandPalette` with `preserve-group-order`, Fuse search over label + keywords, a `#footer` with key hints and an `#empty` state. **No left rail.** With about 20 entries, a rail costs width and splits the 1–9 numbering across views. Group headings are enough.
- **D2 — Group order is Editors, then Panels, then Widgets.** Instances go first because they're the most frequent action once a layout is set up (the ask).
- **D3 — Editor order is fixed:** New Chat, New Terminal, New Editor, New Wiki, New Artifact, New Media. The list is explicit (`EDITOR_ORDER`) rather than taken from object-key order, so it doesn't drift when `PANEL_METADATA` is edited. Editors are always available, so **1–6 always mean the same thing** in every group. Stable numbering falls out of D2 for free.
- **D4 — Labels drop the "Panel" suffix.** The heading carries the category, so entries read "New Terminal" rather than "New Terminal Panel". Panels and Widgets keep their bare titles.
- **D5 — Docked single-instance entries stay listed.** They are not hidden. Each shows an `Open` badge in the trailing slot (plus "here" when it's already in this group), and selecting it **moves it into this group and focuses it**. Selecting an entry that's already in this group just focuses it. This keeps positions stable (D6) and turns the "+" into a "bring X here" action, which is what a user clicking "+" on a group wants.
- **D6 — Number keys 1–9 pick instantly.** They bind to the first nine **catalog** entries (Editors → Panels → Widgets, canonical order), across group boundaries, and only work while the search term is empty. The dynamic "Move here" rows (D13) are never numbered, so their presence never shifts a number.
  - A bare digit with no modifier, pressed while the query is empty, selects the entry. The keystroke is swallowed, so it never reaches the input.
  - Once you start typing, digits go into the query and the number badges hide. Picking from filtered results uses Enter or the arrow keys, as in the model selector.
  - Numbers are rendered as a `UKbd` in a fixed-width leading gutter, so labels stay aligned.
- **D7 — Global shortcut `panel.addToGroup` (default `ctrl_k ctrl_n`)** opens the picker on the target group, which resolves as follows:
  - The active Dockview group, if it's a standard group.
  - Otherwise, when the chat zone is active, the most recently active standard group.
  - Otherwise, the first standard group.
  - Otherwise nothing opens. The command stays enabled and shows a toast.

  The shortcut is registered in `SHORTCUT_DEFAULTS`, so it's rebindable in the existing shortcut settings. It also gets a command palette entry, "Panels: Add Panel to Group…", per standing policy. The open request uses the same **nonce-request pattern** as `chatStore.agentPickerRequest`: the layout store bumps `{ groupId, nonce }` and the matching `PanelTabAdd` opens its popover. No new service is involved.
- **D8 — New entries always spawn into the clicked group.** This includes New Chat: pass `referenceId`/group to `openConversationPanel`. It fixes the center-column bug.
- **D9 — Search keywords.** Add an optional `keywords?: string[]` to `PanelMeta` for aliases. Examples:
  - terminal: shell, console, pty
  - editor: code, file
  - kanban: board, tasks, cards
  - git: source control, scm
  - insights: devtools, network, console

  The category name is also indexed, so typing "widget" lists all widgets. During a search, each item's `suffix` shows its category (same trick as the model selector's brand suffix).
- **D10 — Trailing slot.** It shows the entry's existing toggle/focus shortcut, if any, as dimmed `UKbd`s (for example Explorer shows `ctrl_b` and Git shows `ctrl_shift_g`), resolved through `useShortcuts().resolve`. This is free discoverability, and the `Open` badge from D5 sits beside it. No capability badges.
- **D11 — No new settings key beyond the rebindable shortcut.** Number picking is always on. It only fires on an empty query in a popover you opened on purpose, so there's nothing to conflict with.
- **D12 — Placement.** Edge groups open upward (`side: 'top'`), as today. The chat-zone group still suppresses its "+" (`layout.isChatZoneGroup`). The popover is narrower than the model selector: `w-[min(22rem,calc(100vw-2rem))]`.
- **D13 — "Move here" section: bring an existing instance into this group without dragging.** D5 already covers single-instance panels and widgets through their `Open` badge row. This section covers the rest: live **multi-instance** panels docked in *other* groups, such as terminal groups, chat conversations (`chat:<convId>`), editor/wiki/artifact/media instances, and dynamic timers. Singletons and widgets are deliberately excluded so no panel is listed twice.
  - **Placement:** a fourth group headed **Move here**, between Editors and Panels. It's omitted when empty.
  - **Rows:**
    - The label is the panel's **live title**, e.g. `auth.ts`, the conversation title, or `Terminal 2`. It comes from `panel.api.title`, which `PanelTab` already tracks via `onDidTitleChange` ([[dockview-tab-title-set-from-content]]).
    - The icon comes from the kind's `PanelMeta.icon`.
    - The suffix says where the panel lives now: the edge side for edge groups, otherwise "with <front tab title>".
    - The trailing slot shows a muted move icon. Rows are unnumbered.
  - **Order and cap:** rows are sorted most-recently-active first. With an empty query the section shows the top **5**, and the footer hint notes "search for all open panels" when more exist. A search matches every eligible panel, just as the model selector trims OpenRouter to a shortlist until you search.
  - **Eligibility:**
    - The panel is docked in a different group than this one.
    - Its capabilities say it's movable (`panelCapabilities(role, mode).movable`). That excludes the chat-zone occupant in Chat Mode.
    - It isn't popped out.
  - **Selecting a row** calls `movePanelToGroup(panelId, groupId)` (see D5) and then focuses the panel. If that empties the source group, Dockview's normal empty-group handling applies. Verify that edge groups survive, and re-use the preset edge-group handling if they don't.
  - **State:** the layout store keeps an in-memory MRU list, `panelMru: string[]`. It's updated from the existing `onDidActivePanelChange` hook (the same place that sets `activePanelId`), pruned on panel removal and capped at about 50 entries. It isn't persisted: recency across restarts has no value here, and persisting it would churn layout saves.

## Layout sketch

```
┌ Add panel ─────────────────────────────── ┐
│ 🔍 Search panels…                         │
├───────────────────────────────────────────┤
│ EDITORS                                   │
│ [1] 💬 New Chat                           │
│ [2] >_ New Terminal              ⌃K ⌃T    │
│ [3] </> New Editor                        │
│ [4] 📖 New Wiki                           │
│ [5] ◇ New Artifact                        │
│ [6] 🖼 New Media                          │
│ MOVE HERE                                 │
│     </> auth.ts        with Git      ⇥    │
│     >_ Terminal 2      Bottom        ⇥    │
│     💬 Fix login bug   with Agents   ⇥    │
│ PANELS                                    │
│ [7] 🗂 Explorer            Open   ⌃B      │
│ [8] 🤖 Agents                     ⌃⇧T     │
│ [9] ⎇ Git                  Open·here ⌃⇧G  │
│     📝 Markdown                   ⌃⇧M     │
│     …  Preview · Insights · Wellbeing ·   │
│        Settings · Kanban · timers         │
│ WIDGETS                                   │
│     🧩 Todo                               │
├───────────────────────────────────────────┤
│ 1–9 quick pick   ↑↓ navigate   ↵ open     │
└───────────────────────────────────────────┘
```

While searching: numbers hide, the headings stay (Fuse ranks within the preserved group order), and the suffix shows the category.

## Architecture

- **`usePanelCatalog(containerApi, groupId)`** is a new composable in `src/renderer/src/composables/`. It's the single place that turns `PANEL_METADATA` + dynamic timers + active widgets + the live Dockview state into an ordered, categorized list. Each entry is `{ id, kind: 'editor'|'panel'|'widget', label, icon, keywords, openState: 'closed'|'open'|'here', shortcut?, number?, spawn() }`. It carries no Vue UI, so the ordering, numbering and open-state logic can be unit-tested. The spawn functions currently in `PanelTabAdd.vue` (`addPanelSplit`, `addDynamicTimerPanel`, `addWidgetPanelHere`, `addInstancePanelHere`) move in here, and their shared "focus if docked, else addPanel within" code folds into one helper.
- **Layout store additions:**
  - `movePanelToGroup(panelId, groupId)`, following the existing `panel.api.moveTo({ group })` usage at `layout.ts:1290`.
  - `panelPickerRequest` nonce with `requestPanelPicker(groupId?)`.
  - Tracking of the last active standard group.
  - `panelMru` (D13). It lives beside `activePanelId` and isn't persisted.
- **`usePanelCatalog`** also returns a separate `movable` list for D13 (live instances elsewhere, MRU-sorted). It's kept apart from the static catalog so numbering logic never sees it.
- **`PanelTabAdd.vue`** shrinks to trigger + popover + palette rendering over the catalog. It's reasonable to extract `PanelPicker.vue` if the template grows, since `AgentSelector` is the sibling reference.
- **Out of scope for now:** adopting the Editors/Panels/Widgets taxonomy in the View menu and the command palette's `view:*`/`panel:focus-*` categories. The composable makes that a cheap follow-up. The same goes for user-assignable number slots and frecency ordering; fixed order is what makes 1–9 memorable.

## Open questions (defaulted, flip if wrong)

1. **Wellbeing dynamic timers** go under **Panels**, appended after the built-ins so they never shift built-in numbers. They're single-instance, user-configured panels, not API widgets.
2. **Number keys are positional, not user-assigned.** Pinning "slot 1 = Terminal" per user is deferred. D3's fixed order covers the common case.
3. **D5 move-here vs focus-in-place.** The default is move, because the "+" is scoped to a group. If users find that surprising, fall back to focus plus an `Open` badge.
4. **D13 placement and scope.** The "Move here" section sits between Editors and Panels, capped at 5 MRU rows. If moving is the more common action than spawning, put it above Editors; numbers are unaffected either way. It lists every open instance elsewhere, not just the front tab of each group; the cap keeps it short.

## Cards (WS9)

1. **Panel catalog composable.** `usePanelCatalog`, `PanelMeta.keywords`, `EDITOR_ORDER`, the de-duplication fix, and unit tests.
2. **Panel picker UI.** The `UPopover` + `UCommandPalette` swap, number quick-pick, the `Open` badge with move-here, the trailing shortcut kbds, New Chat into the clicked group, and a live-app screenshot check.
3. **Keyboard entry point.** The `panel.addToGroup` shortcut, a command palette entry, the nonce request, and target-group resolution.
4. **"Move here" section (D13).** The `panelMru` store state, the `movable` list in the catalog, the new palette group, and move + focus on select.
