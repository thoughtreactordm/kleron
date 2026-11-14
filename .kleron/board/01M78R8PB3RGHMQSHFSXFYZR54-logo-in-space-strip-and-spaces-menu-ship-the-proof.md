---
taskId: 01M78R8PB3RGHMQSHFSXFYZR54
title: 'Logo, in-space strip and Spaces menu: ship the proof'
status: in-progress
priority: high
labels:
  - p1
workstream: WS35
workstreamId: WS35-7
dependsOn:
  - 01M78R8EYN1M42W9V9YAYM6F7A
order: 0
created: '2026-11-12T20:47:54.209Z'
updated: '2026-11-14T07:02:44.088Z'
---
Spec: [[spec-hub]] (H15 to H18, H20, Navigation: Attention on the logo, Spaces menu).

The strip proof built this navigation: `HubLogoButton` (tooltip "Spaces", `aria-expanded`, toggles the strip in a space and folds the column in the Hub), the in-space strip as a shell column that pushes the grid, Esc closing it from inside, the logo's attention animation, and a Spaces menu leading the menu bar. This card verifies it, takes out the proof scaffolding, and ships it on every platform, macOS included (H20).

## State after WS35-6 (read first)
WS35-6 (merged into `ws35/integration`, `02e2e960`) already did part of this card. Don't redo it:
- **Strip tiles are on the registry.** `useSpacesStrip().spaces` is every registry space this window can open (local spaces, and workspaces where enabled), built with `toStripSpace`. `orderStrip` picks the strip's tiles from it. The Hub's Spaces column reads the same list. `currentId` is `registry.liveId`.
- **Gone:** the mock seed, `MOCK_SIBLING_FOLDERS`, `REAL_ID`, `simulatedCurrent`, `switchTo`, `suspend`, `addLiveSpace`, `raiseAttention`, `resolveAll`, `reset`, the "Mock space" toast, and `SpacesProofMenu.vue`. Suspend is also out of the peek until P2.
- **`enterSpace(id)`** opens a space that isn't open through `registry.open(entry)`, keeps the strip open and leaves the Hub. It resolves `true`/`false` and reports its own failures. `togglePin` goes through `registry.setPinned`.
- **Attention source:** the live space's `attention` is `useNeedsYou(registry.liveId)` (WS35-4), with items `{ id, spaceId, kind, label, createdAt, context, target }`. `SpaceAttention.at` is now `createdAt`. `attentionElsewhere` / `attentionCount` count other live spaces only, so they are always 0 in P1. Gating the logo's animation is still this card's.
- **Keyboard:** the tile's `UButton` is the peek popover's direct trigger, so focus opens the peek and Enter switches.
- **Strip foot:** in a space, the strip's `#bottom` slot shows `FamiliarGlyphButton` (Vivi's glyph, an unread badge, a drop target for hand-over, and a click that opens the inbox). Include it in the 26px-axis and layout checks.
- **Settings:** `hub.columnExpanded` and `hub.rightColumnExpanded` exist (hidden, `tier: 'ungated'`). **`hub.stripOpen` doesn't exist yet**, and `open` is still in-memory.
- **Still to do here:** gate the logo's attention signal, the macOS corner, `hub.stripOpen`, the native views' bounds check, both Spaces menus (the renderer `spacesMenu` in `TopMenu.vue` already runs on the new `spaces`/`enterSpace`, but still has its "WS35 strip proof" comment and no needs-you badge or `Spaces (N)` label), the macOS native menu, and the proof comments in `App.vue` and `TopMenu.vue`.

## Scope
- **Logo.** Check every platform branch of `TopMenu.vue`. The About modal's large logo is untouched.
- **macOS corner (H20, concept B in `docs/plans/hub-mac/`).** Set `trafficLightPosition` on the main window (`src/main/window/WindowManager.ts`, roughly `{ x: 52, y: 12 }`, tuned so the lights centre in the 35px header) so the lights sit to the right of the logo. The macOS branch of `TopMenu.vue` then renders the logo first at 26px, like Windows and Linux, with the header content starting after the lights. Leave popout windows (`PopoutWindowManager.ts`) on default lights unless they show the logo.
  - Verify on a Mac: whether `env(titlebar-area-x)` / `-width` follow the moved lights (if they don't, add a mac-only pad after the lights), and where the lights reappear during the full-screen reveal (pointer at the top edge) and whether they cover the logo.
- **Attention signal off in P1.** The nudge, glow, bursts and sheen are driven by the mock feed (`attentionElsewhere`). In P1 there are no other live spaces, so the logo stays at rest. Keep the animation code, gated on the feed P3 will supply.
- **Strip tiles on the registry (H16, H18).** Today `useSpacesStrip().spaces` is the mock seed plus the real project, and a tile click (`enterSpace` → `switchTo`) only moves a simulated "current" marker, so nothing switches from inside a space. Build the tiles from the registry: the live space's tile, then the pinned spaces in `pinOrder` slots (not-live pins dimmed, no dot), each via `toStripSpace`. Clicking a pinned space that isn't open goes through `useSpaceRegistry().open(entry)` (added in WS35-3; a normal project or workspace switch in P1), and the strip stays open in the new space. The peek's pin toggle uses `registry.setPinned` rather than the mock `togglePin`. `currentId` becomes `registry.liveId`, so `REAL_ID` goes too. *(Done in WS35-6. Verify only.)*
- **In-space strip.** It pushes the grid rather than overlaying it. Check that the Preview and Artifact native views' bounds follow the strip opening and closing, and that it reads as separate from the Explorer edge rail in the Agentic and Designer presets. The open state is remembered across switches and restarts (`hub.stripOpen`, WS35-8; default closed).
- **Spaces menu, Windows/Linux** (`spacesMenu` in `TopMenu.vue`): Go to Hub / Back to <space>, Show/Hide Spaces Strip (Fold/Unfold Spaces Column in the Hub), then Needs you, Open and Pinned. The trigger carries the needs-you count badge, and the collapsed menu shows `Spaces (N)`. Put it on the registry and the real Needs-you list (WS35-4) instead of mock spaces.
- **Spaces menu, macOS:** a native menu after Go, built in main (alongside the existing `Menu.buildFromTemplate` in `WindowManager.ts`) from the registry and the attention feed, and rebuilt when either changes or the Hub/space state flips. Same items as the renderer menu, with the count in the title, `Spaces (N)`. Actions go to the renderer over the existing `menu:execute` channel (as the schema menus already do), so both menus share one set of handlers.
- **Remove the proof scaffolding:** `SpacesProofMenu.vue` (the flask menu), the mock helpers in `useSpacesStrip.ts` (`seed`, `MOCK_SIBLING_FOLDERS`, `REAL_ID`, `simulatedCurrent`, `addLiveSpace`, `raiseAttention`, `resolveAll`, `reset`, the "Mock space" toast, the simulated `switchTo` and `suspend`), and the proof comments in `App.vue`, `Hub.vue`, `SpacesStripShell.vue` and `TopMenu.vue`. (`HubSpacesColumn.vue` is already off the mocks, WS35-3.) *(Mostly done in WS35-6. The proof comments in `App.vue` and `TopMenu.vue` remain.)*
- Don't add `api.addPanel` or any Dockview edge group for this. It's shell chrome, not a panel.

## Done when
- From inside a space, clicking a pinned space in the strip opens it, and the strip and Spaces menu show the same spaces as the Hub's column.
- Toggling the strip doesn't jank the terminals or editor (one reflow), and native views stay aligned.
- Checked in the user's dev instance on the Agentic and Minimal presets, and on a Mac, both windowed and in full screen: the logo, the Hub button and the tiles share the 26px axis.
- The macOS Spaces menu lists the same spaces as the strip and stays in step with switches.
- `grep -ri "mock\|proof" src/renderer/src/components/hub src/renderer/src/composables/useSpacesStrip.ts` comes back clean.
- Lint and typecheck pass.
