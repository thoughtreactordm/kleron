---
title: 'Spec: 0.30.0 Bugs & Tweaks 2'
created: '2026-12-21T22:38:10.181Z'
updated: '2026-12-21T22:38:10.181Z'
---
**Status:** Cut to board · **WS69** (`ws69/integration`, cut from `0-30-0/integration`) · 2026-12-21 · Source list: [[0-30-0-bugs-tweaks-part-2]] · Siblings: [[spec-checks-handback]] (WS70), [[spec-composer-faux-formatting]] (WS71), [[spec-hot-settings]] (WS72)

Causes below were traced in the code on 2026-12-21. "Confirmed" means the code (or a live run) shows it; "likely" means it still needs a repro. Line numbers are from that date.

## Decisions

| ID | Decision |
|---|---|
| **B1** | **Claude usage: read the new `/usage` format.** Confirmed by running `claude -p /usage`. The session line is now `5% used · 52m of 5h · resets …` and the weekly line `1% used · day 1 of 7 · resets …`. `USAGE_LINE` in `src/main/services/usage/claudeUsage.ts` expects `resets` straight after `% used`, so both lines are rejected and only the Fable line matches. Match strictly up to `% used`, then look for the reset text separately: an unknown segment may cost the countdown, never the window. Log a warning when a `Current …` line doesn't parse. |
| **B2** | **Model selector: the effort strip shows the selected model, never the hovered one.** Confirmed: `stripPreviewAgent` in `AgentSelector.vue` returns `highlighted ?? selected`, and Reka highlights on hover. Selecting a model is what brings up its effort. Applies to every tab of the picker. Keep `highlightedId` for the star shortcut. |
| **B3** | **Submitting a pinned card assigns it** to that chat, or to the Familiar when the message goes to one. Confirmed: nothing on the submit path touches bindings today. Rules are below. |
| **B4** | **Scope decks hold their scroll while open.** Confirmed: any board change rebuilds `groups` in `KanbanScopeDeck.vue`, and `UCommandPalette` then highlights and scrolls to the first item. Show a snapshot that refreshes on open and on search. |
| **B5** | **One sash everywhere.** Every resize handle uses the shared sash style and follows Flush or Spaced. The outliers are Terminal panes and Prose. |
| **B6** | **Browser: Hard reload and Disable cache** in a menu on the Reload button. |
| **B7** | **macOS Hub logo stays still, lined up with the Space Strip.** Confirmed: the logo is centred at 26px and the 64px strip at 32px. |
| **B8** | **Project navigator keeps a fixed width** and truncates long names. |
| **B9** | **Switching between loaded spaces gets a short fade, no blur.** Today it flips instantly. |
| **B10** | **Antigravity answers are sent, not queued,** when the agent is only waiting for that answer. Likely cause only; repro first. |

## B3 rules: assigning a pinned card

- Assign only when the card has no binding **and** the chat has no card. Never take a card from another chat or replace a worktree binding.
- With several pins, assign the first eligible card. The others stay as context.
- Assignment does not move the card between columns.
- Check and bind in main, against the space the chat belongs to. The renderer's binding list only covers the open project.
- Queued messages assign when they are actually sent.
- Familiar threads return before `sendMessage`, so claim the card for the job's chat on that route (`useSquadThreads.ts`).
- Show a toast with Undo, because pinning a card only to ask about it will also assign it.

## B4 scope

`PanelScopeDeck.vue` (Editor, Wiki, Artifacts, Media) has the same exposure. There the snapshot must also refresh when `loading` or `items` change, or late results never appear. Quick-pick numbers read the same snapshot as the list on screen.

## B5 scope

| Sash | Change |
|---|---|
| `TerminalPaneGroup.vue` | `panelSashClass('horizontal', { mode: 'native-view' })`, plus `data-sash-active` while dragging |
| `ProsePanel.vue` | `panelSashClass` through the `ui` prop, hit area in line with the Kanban split |
| `components/layout/ResizeHandle.vue` | Delete: no usages found, only the generated `components.d.ts` entry |

Dockview's own sashes in `PanelHost.vue` are the reference. The 4px native-view hit areas and the resting line inside a shared card are deliberate and stay.

## B6 details

- **Hard reload** is a one-off reload that ignores the cache (CDP `Page.reload` with `ignoreCache: true`).
- **Disable cache** is a persisted setting, `browser.disableCache`, default off, applied with `Network.setCacheDisabled`.
- Never use `session.clearCache()`: dev-server previews share the app's default session.
- CDP detaches on warm and inactive tabs, so reapply each time it attaches. Background tabs load without CDP at first; reload them without cache when they arm.
- A comment in `previewReadback.ts` says enabling the Network domain already disables the disk cache. Test that first. If true, the toggle must also make "off" mean the cache works.
- Ships with its setting in `SettingsPreview.vue`, palette entries for both, and a visible sign on the Reload button while the cache is off.

## B7 details

Use the 64px logo cell on every platform, drop `alignToStrip` from `HubLogoButton.vue`, move the traffic lights in `WindowManager.ts` to about `x: 60`, and adjust the spacer in `TopMenu.vue`. Nothing moves when the strip opens or closes. Needs a check on a real Mac, windowed and full screen.

## B8 and B9 details

- The pill in `ProjectPicker.vue` resizes up to three times per switch: the branch clears, the name changes, the branch returns. Start from `w-[min(24rem,42vw)]`. Keep clearing git state on leave, so an old branch never shows under a new project. The full name goes in a tooltip.
- Fade the name and the incoming grid over about 120ms. The veil for spaces that aren't loaded and the Hub camera move stay as they are.
- Browser and Artifact views are native and don't fade with the page. Check that they don't flash; if they do, show them when the fade ends.
- No fade under `prefers-reduced-motion`.

## B10 plan

1. Reproduce with a Gemini model and compare the time of the `[AgyAcpChat] turn-end` entry in `diagnostics.jsonl` with the time of the answer.
2. If the turn was still open: raise the question card from `settleTurn`, after `turn:end`. If the prompt is still open a few seconds after `ask_question`, cancel it quietly. First check live that `agy` still takes the next prompt as the answer after a cancel.
3. If the turn had already ended: the fault is in the renderer's streaming or queue state (`Chat.vue`, `isStreamingFor`, the dispatch claim). Fix it there.

Don't make the card's `resume` interrupt turns in general. It also serves timed-out `kleron_ask_user` calls, where the agent may still be working.

## Cards

| Card | Covers |
|---|---|
| WS69-1 | B1 Claude usage |
| WS69-2 | B2 model selector |
| WS69-3 | B3 pinned card |
| WS69-4 | B4 scope decks |
| WS69-5 | B5 sashes |
| WS69-6 | B6 Browser cache |
| WS69-7 | B7 macOS logo |
| WS69-8 | B8, B9 navigator and space fade |
| WS69-9 | B10 Antigravity answers |

WS69-7 and WS69-8 both touch the top bar, so run them one after the other.
