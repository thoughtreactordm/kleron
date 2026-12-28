---
title: 'Spec: Hot Settings'
created: '2026-12-21T22:38:55.060Z'
updated: '2026-12-21T22:38:55.060Z'
---
**Status:** Cut to board · **WS72** (`ws72/integration`, cut from `0-30-0/integration`) · 2026-12-21 · Source list: [[0-30-0-bugs-tweaks-part-2]] · Related: [[spec-settings-collections]], [[spec-experience-modes]]

## Why

Changing something about the panel in front of you means leaving it, opening Settings and finding the right tab. Each panel with its own settings should offer the useful ones on the spot.

## Decisions

| ID | Decision |
|---|---|
| **H1** | **The popout belongs to the panel.** The Terminal's shows terminal settings, the Kanban's shows kanban settings. It follows whichever tab is active in that panel group. |
| **H2** | **A curated list per panel**, about 4 to 8 settings, chosen by hand. "More settings…" at the bottom opens that panel's section on the Settings page. |
| **H3** | **Same settings, same values as the Settings page.** Changes save instantly. With two terminals open, changing the font size changes both. Separate values per open panel are out of scope. |
| **H4** | **One shared button in the panel header**, in `PanelActions.vue`, left of the lock and maximize buttons. It is hidden for panels with no list. |
| **H5** | **Edge rails get it too**, since Explorer, Git and Agents usually live there. |
| **H6** | **Chat is placed separately**, because the chat zone hides the shared header. Its settings go into the existing chat adjustments control beside the model selector. No second gear button. |
| **H7** | **Existing quick controls stay.** The Kanban properties popover, Explorer's hide-ignored toggle and History's scope control are not repeated in the popout. |
| **H8** | **The list lives next to the panels, in shared code**, as a typed map from panel id to setting keys. A test fails on a key that doesn't exist or is marked hidden from agents (secrets). |

## Starting lists

| Panel | Settings |
|---|---|
| Editor | `editor.fontSize`, `editor.wordWrap`, `editor.lineNumbers`, `editor.renderWhitespace`, `editor.formatOnSave`, `editor.autoSave`, `editor.diffLayout` |
| Terminal | `terminal.fontSize`, `terminal.cursorStyle`, `terminal.cursorBlink`, `terminal.copyOnSelect`, `terminal.rightClickPaste`, `terminal.padding` |
| Browser | `preview.defaultZoom`, `preview.autoStartOnProjectOpen`, `browser.maxWarmTabs`, `browser.insightsDefaultDock`, `agents.preview.control`; add `browser.disableCache` once WS69-6 lands |
| Insights | `insights.defaultTab`, `browser.insightsDefaultDock` |
| Kanban | `kanban.showTriageSection`, `kanban.inspectorMode`, `kanban.confirmCardDelete`, `kanban.autoDoneOnMerge`, `kanban.moveToInProgressOnKickoff` |
| Wiki | `wiki.defaultMode`, `wiki.showToc`, `wiki.showMeta`, `wiki.showBacklinks` |
| Prose | `prose.rails.navigator`, `prose.rails.toc`, `prose.autosave`, `prose.navigator.showAssets` |
| Explorer | `explorer.search.maxResults`, `explorer.deleteUndoSeconds` |
| Git | `general.confirmBeforeCheckout` |
| History | `git.history.maxCommits` |
| Media | `media.defaultPlaybackSpeed`, `media.waveformResolution` |
| Agents | `agents.showBackgroundTasks`, `agents.memoryLimit` |
| Wellbeing | `wellbeing.hydration.enabled`, `wellbeing.posture.enabled`, `wellbeing.getUp.enabled`, `wellbeing.extremeUsage.enabled` |
| Chat | `chat.density`, `chat.verbosityMode`, `chat.tools.autoExpandMode`, `chat.queue.autoSend`, `chat.rolodex.enabled`; add `chat.composerFormatting` once WS71-2 lands |
| Artifact, Widget, Settings | None for now |

These are a first pick from the setting names. Drop any that only take effect after a restart or that a panel's own toolbar already offers.

## How it's built

- **Popout:** `UPopover`, titled with the panel's name. Each row has the label and its control. The description goes in a tooltip.
- **Controls:** reuse `SettingControl.vue`. It has no on/off control, so booleans currently fall through to a text box; add a `USwitch` branch there.
- **Labels and bounds** come from `SETTINGS_METADATA`. Nothing is written twice.
- **More settings…** uses the existing `openSettingsAt`.
- **Experience modes:** hide a row when the current mode hides that setting on the Settings page.
- **Browser and Artifact panels** use native views, which draw above the page. The popout must register with the existing overlay handling (`useOverlayObserver.ts`) so it isn't drawn underneath.
- **Narrow panels:** the button stays visible. Tabs overflow first.

## Shortcut and palette

- Palette entry "Panel settings", acting on the active panel. If that panel has no list, it opens the Settings page.
- One rebindable shortcut for the same action. Pick a free combination from `src/shared/shortcuts.ts`.
- Focus moves into the popout on open and returns to where it was on close.

## Cards

| Card | Covers | Depends on |
|---|---|---|
| WS72-1 | The map and its test, the boolean control, the popout, the header button, palette entry and shortcut, and all panels except Chat | |
| WS72-2 | Chat placement | WS72-1 |
