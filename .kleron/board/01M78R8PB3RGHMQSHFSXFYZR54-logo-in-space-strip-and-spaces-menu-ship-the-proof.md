---
taskId: 01M78R8PB3RGHMQSHFSXFYZR54
title: 'Logo, in-space strip and Spaces menu: ship the proof'
status: todo
priority: high
labels:
  - p1
workstream: WS35
workstreamId: WS35-7
dependsOn:
  - 01M78R8EYN1M42W9V9YAYM6F7A
order: 68
created: '2026-11-12T20:47:54.209Z'
updated: '2026-11-14T03:42:30.709Z'
---
Spec: [[spec-hub]] (H15 to H18, H20, Navigation: Attention on the logo, Spaces menu).

The strip proof built this navigation: `HubLogoButton` (tooltip "Spaces", `aria-expanded`, toggles the strip in a space and folds the column in the Hub), the in-space strip as a shell column that pushes the grid, Esc closing it from inside, the logo's attention animation, and a Spaces menu leading the menu bar. This card verifies it, takes out the proof scaffolding, and ships it on every platform, macOS included (H20).

## Scope
- **Logo.** Check every platform branch of `TopMenu.vue`. The About modal's large logo is untouched.
- **macOS corner (H20, concept B in `docs/plans/hub-mac/`).** Set `trafficLightPosition` on the main window (`src/main/window/WindowManager.ts`, roughly `{ x: 52, y: 12 }`, tuned so the lights centre in the 35px header) so the lights sit to the right of the logo. The macOS branch of `TopMenu.vue` then renders the logo first at 26px, like Windows and Linux, with the header content starting after the lights. Leave popout windows (`PopoutWindowManager.ts`) on default lights unless they show the logo.
  - Verify on a Mac: whether `env(titlebar-area-x)` / `-width` follow the moved lights (if they don't, add a mac-only pad after the lights), and where the lights reappear during the full-screen reveal (pointer at the top edge) and whether they cover the logo.
- **Attention signal off in P1.** The nudge, glow, bursts and sheen are driven by the mock feed (`attentionElsewhere`). In P1 there are no other live spaces, so the logo stays at rest. Keep the animation code, gated on the feed P3 will supply.
- **In-space strip.** It pushes the grid rather than overlaying it. Check that the Preview and Artifact native views' bounds follow the strip opening and closing, and that it reads as separate from the Explorer edge rail in the Agentic and Designer presets. The open state is remembered across switches and restarts (`hub.stripOpen`, WS35-8; default closed).
- **Spaces menu, Windows/Linux** (`spacesMenu` in `TopMenu.vue`): Go to Hub / Back to <space>, Show/Hide Spaces Strip (Fold/Unfold Spaces Column in the Hub), then Needs you, Open and Pinned. The trigger carries the needs-you count badge, and the collapsed menu shows `Spaces (N)`. Put it on the registry and the real Needs-you list (WS35-4) instead of mock spaces.
- **Spaces menu, macOS:** a native menu after Go, built in main (alongside the existing `Menu.buildFromTemplate` in `WindowManager.ts`) from the registry and the attention feed, and rebuilt when either changes or the Hub/space state flips. Same items as the renderer menu, with the count in the title, `Spaces (N)`. Actions go to the renderer over the existing `menu:execute` channel (as the schema menus already do), so both menus share one set of handlers.
- **Remove the proof scaffolding:** `SpacesProofMenu.vue` (the flask menu), the mock helpers in `useSpacesStrip.ts` (`seed`, `addLiveSpace`, `raiseAttention`, `reset`, the "Mock space" toast, the simulated `suspend`), and the proof comments in `App.vue`, `Hub.vue`, `HubSpacesColumn.vue`, `SpacesStripShell.vue` and `TopMenu.vue`.
- Don't add `api.addPanel` or any Dockview edge group for this. It's shell chrome, not a panel.

## Done when
- Toggling the strip doesn't jank the terminals or editor (one reflow), and native views stay aligned.
- Checked in the user's dev instance on the Agentic and Minimal presets, and on a Mac, both windowed and in full screen: the logo, the Hub button and the tiles share the 26px axis.
- The macOS Spaces menu lists the same spaces as the strip and stays in step with switches.
- `grep -ri "mock\|proof" src/renderer/src/components/hub src/renderer/src/composables/useSpacesStrip.ts` comes back clean.
- Lint and typecheck pass.
