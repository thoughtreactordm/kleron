---
title: Accessibility Audit (Nov 2026)
created: '2026-11-16T21:30:00.000Z'
updated: '2026-11-16T21:30:00.000Z'
---
An accessibility audit of the Kleron renderer at **0.28.0-beta.2** (branch `0-28-0/integration`, commit `9536d7f0`), measured against **WCAG 2.2 AA**. Findings are ranked by user impact. Related: [[spec-theme-token-layer]], [[spec-panel-picker]], [[multi-panel-design]].

## Method

- **Static scan** of all 307 `.vue`/`.css` files under `src/renderer/src`, looking for: icon-only `UButton`s without a name; `UInput`/`USelect`/`USwitch` controls outside a `UFormField` or `<label>`; click handlers on non-interactive elements; `outline:none` rules; hover-only reveals; reduced-motion and forced-colors support; live regions; and dialog naming. Every heuristic was spot-checked against the source to remove false positives.
- **Runtime scan** of the built app (`out/`) under Playwright `_electron`, with an isolated profile and a scratch project seeded from this repo's own board and wiki. axe-core 4 ran with the `wcag2a/aa`, `wcag21aa`, `wcag22aa` and `best-practice` rule sets on these views:
  - the onboarding wizard
  - the main workspace (Explorer, Chat, Kanban, Wiki)
  - the command palette
  - the kanban card side panel
  - the workspace in light mode
- **Keyboard probe:** 25 Tab presses from the top of each view, recording the focused element, its accessible name, and whether it showed a focus indicator.
- **Not covered:** a screen-reader pass with Orca or NVDA, 200%/400% zoom and reflow, Windows high contrast, and the Settings dialog at runtime (the gear button couldn't be targeted by name, which is itself finding 2; Settings forms were covered statically). The CodeMirror editor, the xterm terminal and the Hub views were not scanned at runtime.

## Summary

| # | Finding | WCAG | Severity | Scale |
|---|---|---|---|---|
| 1 | Kanban cards can't be operated from the keyboard | 2.1.1 A | Critical | Whole board |
| 2 | Icon-only buttons have no accessible name | 4.1.2 A | Critical | 13 at runtime, 63 in source |
| 3 | Triage collapsible is a `div` "button" | 2.1.1 / 4.1.2 A | Critical | 1 |
| 4 | Form controls labelled only by placeholder | 1.3.1 / 3.3.2 / 4.1.2 A | Serious | ~63 controls |
| 5 | `text-dimmed` fails contrast in both themes | 1.4.3 AA | Serious | 203 uses, 85 files |
| 6 | `<html>` has no `lang` | 3.1.1 A | Serious | 1 line |
| 7 | Command palette and Subagent modal have no accessible name | 4.1.2 A | Serious | 2 |
| 8 | Visible label not included in accessible name | 2.5.3 A | Serious | 5 at runtime |
| 9 | Clickable `div`/`span`s and resizers with no keyboard path | 2.1.1 A | Serious | 26 |
| 10 | Focus is invisible on tree rows and hover-only actions | 2.4.7 AA | Serious | ~12 sites + tree |
| 11 | Streaming chat output is not announced | 4.1.3 AA | Moderate | Chat |
| 12 | Small targets in the card editor | 2.5.8 AA | Moderate | 2+ |
| 13 | No page landmarks | best practice (1.3.1) | Moderate | App shell |
| 14 | Hidden widget iframes have no title | 4.1.2 A | Minor | Per widget |
| 15 | Reduced motion is mostly ignored; no forced-colors support | 2.3.3 AAA / best practice | Minor | 217 animation sites |

**What's already done well:**
- The onboarding wizard traps focus correctly, and its close button and experience-mode radios are named.
- All 45 `UModal`s get a focus trap and Escape-to-close from Reka.
- 364 `UFormField` wrappers mean most Settings controls are labelled.
- Dockview tabs and `.panel-host` have `:focus-visible` styles.
- Chat auto-scroll and the familiar avatar honour `prefers-reduced-motion`.
- The `audit:colours` script already keeps colours on theme tokens, so contrast fixes can happen in one place.

## Findings

### 1. Kanban cards can't be operated from the keyboard (Critical)

`components/panels/kanban/KanbanCard.vue:18`: the card is a `UCard` with `@click`, `@dblclick` and `draggable="true"`, but no `tabindex`, `role` or key handler. A keyboard user can't focus a card, open it (double-click only), select it (so the board's Delete shortcut in `KanbanBoard.vue:83` is unreachable), or move it between columns (drag only). The Tab probe never reached a card.

**Fix:**
- Make each card a focusable `role="button"` (or use a listbox/grid pattern per column).
- Enter opens the card; Space toggles selection.
- Add a keyboard move: Alt+←/→ between columns, Alt+↑/↓ within a column, plus a "Move to…" context-menu item.
- Announce moves through a polite live region.

### 2. Icon-only buttons have no accessible name (Critical)

axe flagged 13 `button-name` violations on the main workspace. The source scan found **63** icon-only `UButton`s with no `aria-label`. Most are wrapped in `UTooltip`, but a tooltip does not provide an accessible name. Hotspots:
- `TopMenu.vue:183`: the Settings gear (the most important one)
- `TopMenu.vue:190`
- `layout/PanelTab.vue:36`: the close button on vertical dockview tabs
- `layout/PanelActions.vue:9,19`, `layout/PanelTabAdd.vue:14`, `layout/PopoutShell.vue:26`
- `git/GitBranchBar.vue:45–89`: pull, push and fetch
- `git/GitChangesList.vue:51,62`
- `code/DiffTab.vue:6–63`
- `chat/AgentMessage.vue:85–110`, `chat/ChatFileReference.vue:27,37`
- `TerminalPanel.vue:62–139`, `TerminalPaneGroup.vue:53,62`
- `FileExplorer.vue:57,67`
- Raw `<button>`s in `widgets/TodoFlyout.vue`, `widgets/PokemonFlyout.vue` and `code/CodeTab.vue:44`

**Fix:**
- Add an `aria-label` that matches the tooltip text.
- Better, wrap this in a small `IconButton` component that takes a required `label` and renders both the tooltip and the `aria-label`.
- Add an ESLint rule (or extend `audit:*`) that fails when a `UButton` has an `icon` but neither `label`, `aria-label` nor slot content.

### 3. Triage collapsible is a `div` "button" (Critical)

`kanban/KanbanTriageSection.vue:8`: the `UCollapsible` trigger slot renders a `div` that gets `type="button"` and `aria-expanded`, but it is not focusable and has no button role. axe reports this as `aria-allowed-attr`. Keyboard users can't expand Triage.

**Fix:** render the slot content inside a `<button type="button" class="w-full …">`.

### 4. Form controls labelled only by placeholder (Serious)

These controls sit outside a `UFormField` or `<label>` and have no `aria-label`; most rely on placeholder text alone:
- 39 `UInput`
- 3 `UTextarea`
- 3 `USelect`
- 9 `USelectMenu`
- 6 `USwitch`
- 3 raw inputs: `TerminalPanel.vue:38`, `chat/ChatSidebar.vue:94` (both rename fields) and `chat/ChatPermissionPrompt.vue:108`

Hotspots:
- The search and filter boxes: `FileExplorer.vue:87`, `files/FindInFilesPane.vue:4,34,41`, `kanban/KanbanToolbar.vue:4`, `wiki/WikiSearchPopover.vue:10`, `prose/ProseSearch.vue:3`, `insights/*`
- The editor find and go-to-line widgets: `code/EditorFindWidget.vue:28,110`, `code/EditorGotoLineWidget.vue:13`
- `git/GitCommitBox.vue:4`
- `kanban/KanbanCardView.vue:18–155`: the card status, priority and workstream pickers
- The unlabelled switches in `SettingsWidgets.vue:63,115`, `SettingsWellbeing.vue:172`, `SettingsProviders.vue:172`, `SettingsDelegation.vue:158` and `prose/ProseProperties.vue:83`

At runtime, the command palette's listbox also had no name (`aria-input-field-name`).

**Fix:** give each control an `aria-label`, or `aria-labelledby` pointing at the adjacent visible text. In the per-row settings switches, point it at the row title.

### 5. `text-dimmed` fails contrast in both themes (Serious)

- **Dark:** `#79716b` on `#231f1e` is **3.41:1**.
- **Light:** `#a6a09b` on `#fafafa` is **2.47:1**.
- Both need 4.5:1 for 12px text.

axe caught this on the status-bar usage meters ("5h", "7d", "30d") and the palette's "exit scope" hint. The token is used **203 times in 85 files**, and 26 more places apply opacity on top of text colours (`text-muted/60` and similar), which pushes them lower still. `text-muted` passed everywhere axe sampled.

**Fix:**
- Raise `--ui-text-dimmed` in the token layer ([[spec-theme-token-layer]]) to at least 4.5:1 against `bg-default` and `bg-elevated` in both modes, and in the Noctalia-derived palettes.
- Reserve sub-4.5 colours for disabled or decorative text only.
- Extend `scripts/audit-colours.mjs` to compute token contrast pairs, and flag `text-*/NN` on body text.

### 6. `<html>` has no `lang` (Serious)

`src/renderer/index.html:2`. Screen readers will guess the pronunciation language. **Fix:** add `<html lang="en">`. The same likely applies to the popout and widget HTML shells.

### 7. Command palette and Subagent modal have no accessible name (Serious)

`CommandPalette.vue:2` and `chat/SubagentModal.vue:4` use `UModal` without a `title`, so their `role="dialog"` has no name (`aria-dialog-name`). **Fix:** pass a `title`, made visually hidden if needed, or set `aria-label` through `:content`.

### 8. Visible label not included in accessible name (Serious)

At runtime, axe flagged five `label-content-name-mismatch` violations:
- The **Toggle workspace mode** button shows "Chat" but is labelled "Toggle workspace mode".
- The project picker trigger.
- The three usage-meter popovers in the status bar.

Voice-control users say what they see, so these buttons can't be activated by voice. **Fix:** start each `aria-label` with the visible text (for example "Chat — toggle workspace mode"), or remove the `aria-label` and let the text name the button.

### 9. Clickable `div`/`span`s and resizers with no keyboard path (Serious)

26 non-interactive elements have click handlers and no `role`, `tabindex` or key handling. Examples:
- `chat/ChatPlanCard.vue:35`: expand or collapse the plan
- `chat/ChatToolCard.vue:30`: expand the tool output
- `TerminalTab.vue:21`: the pending overlay
- `TerminalPanel.vue:49` and `chat/ChatSidebar.vue:104`: rename by double-click

Resize handles are mouse-only: `chat/ChatSidebar.vue:227` and `TerminalPaneGroup.vue:32`. `chat/ContextCardChip.vue:25` has a role but no tabindex or key handler.

**Fix:**
- Use real `<button>`s for expand and toggle controls.
- Give resizers `role="separator"`, `aria-orientation`, `aria-valuenow`, `tabindex="0"` and arrow-key resizing.
- Offer rename through F2 or a context-menu item.

### 10. Focus is invisible on tree rows and hover-only actions (Serious)

- The Tab probe landed on Explorer tree rows (`div[role=treeitem]`) with **no visible focus indicator**.
- **12** `opacity-0 group-hover:opacity-100` reveals have no matching `focus-visible:`/`group-focus-within:` rule, so a keyboard user focuses an invisible button. Examples: `hub/HubSpacesColumn.vue:172` and the row actions in `insights/*`.
- The chat composer textarea showed no indicator of its own; the panel border may provide one through `focus-within`, so check that.

**Fix:**
- Add `.panel-host [role=treeitem]:focus-visible` styling.
- Pair every hover reveal with `focus-visible:opacity-100 group-focus-within:opacity-100`.

### 11. Streaming chat output is not announced (Moderate)

Only `chat/GeneratingIndicator.vue` has `aria-live`. New agent messages, tool results, permission prompts and queue changes are silent to screen-reader users. **Fix:** add one polite live region per chat that announces turn boundaries (for example "Claude replied, 3 tool calls") rather than every streamed token. Use `role="alert"` for permission prompts that block the turn.

### 12. Small targets in the card editor (Moderate)

`kanban/KanbanCardView.vue`: the status and priority chips are `USelectMenu` triggers measuring **53×16px**, below the 24×24px minimum. `size-5` icon buttons in other places are likely borderline. **Fix:** keep the compact visuals but expand the hit area to at least 24px with padding or a pseudo-element.

### 13. No page landmarks (Moderate)

axe's `region` rule placed 384 nodes outside any landmark; the source has only 14 landmark usages. Screen-reader users can't jump between the menu bar, the dock groups and the status bar. **Fix:**
- Mark the top menu as `<header>`/`role="banner"` with a `<nav>`.
- Make the dockview root `<main>`, with each panel group a `role="region"` named after its active panel.
- Mark the status bar `role="contentinfo"`.

### 14. Hidden widget iframes have no title (Minor)

`stores/widgets.ts:321` creates 0×0 sandboxed iframes (`kleron-widget://<id>`) with no `title`. **Fix:** set `iframe.title = \`${widget.name} widget\``, or `aria-hidden="true"` with `tabindex=-1` while the iframe stays offscreen. The axe hit came from the hackernews widget.

### 15. Reduced motion is mostly ignored; no forced-colors support (Minor)

- There are 217 animation and transition sites (`animate-ping` status dots, `chat-entrance`, panel transitions, the Hub backdrop). Only 5 places honour `prefers-reduced-motion`, and the setting in `useThemeSync.ts:232` isn't applied globally.
- There are no `forced-colors` rules anywhere. Windows high-contrast mode will lose borders and focus rings that are drawn with `box-shadow`.

**Fix:**
- Add a global `@media (prefers-reduced-motion: reduce)` block that kills non-essential animations and transitions.
- Add `@media (forced-colors: active)` rules that restore `outline` for focus rings and use `CanvasText` borders.

## Suggested order

1. **Quick wins (≈1 day):** #6 `lang`, #7 dialog names, #14 iframe titles, #3 triage button, #8 label mismatch, and the Settings gear plus the other top-bar icon buttons from #2.
2. **Systemic:**
   - An `IconButton` wrapper plus a lint rule (#2).
   - Raise `text-dimmed` and add a contrast check to `audit:colours` (#5).
   - A global reduced-motion and forced-colors stylesheet (#15).
3. **Interaction work:**
   - Keyboard kanban (#1).
   - Keyboard resizers and expand toggles (#9).
   - Focus visibility (#10).
   - Labelling the remaining placeholder-only inputs (#4).
4. **Screen-reader pass:** landmarks (#13), chat live regions (#11), then a manual Orca walkthrough to cover what axe can't see.

## Re-running

The runtime scan is now `npm run audit:a11y` (`scripts/audit-a11y.mjs`, WS49-6). It builds the app into `node_modules/.cache/kleron-a11y`, launches it under Playwright `_electron` with an isolated profile (HOME and XDG_CONFIG_HOME in a temp dir, onboarding pre-completed) and a scratch git project seeded from this repo's board and wiki. It runs axe-core with the WCAG 2.2 AA tags (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`) on the Hub, Space, Explorer, Chat, Kanban, Wiki (with a doc open), Command Palette, Settings, Editor (a file open) and Terminal, and exits 1 on any critical or serious violation. On Linux it runs under `xvfb-run` when that is installed.

Flags: `--no-build` (reuse the last build), `--only=hub,kanban`, `--json=out.json`, `--screenshots=dir`, `--verbose`, `--headed`, `--keep` (keep the temp profile).

Static checks run in `npm run lint`: `eslint-plugin-vuejs-accessibility` at `error`, plus the local `kleron-a11y/icon-button-name` and `kleron-a11y/no-static-element-interactions` rules (`scripts/eslint/kleron-a11y.mjs`). Mounted keyboard/a11y tests live in `*.dom.test.ts` files (Vitest `dom` project, happy-dom).

The static heuristics (`scan.mjs`, `scan2.mjs`) were not promoted; the lint rules replace them.
