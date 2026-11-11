---
taskId: 01M739NNCVSJ5PVJ1QWSAF8RXE
title: >-
  Spaced panels: shell chrome on canvas (TopMenu, BottomBar, windowChrome,
  pop-outs)
status: in-review
priority: medium
labels:
  - spaced-panels
  - ui-2-0
workstream: WS9
workstreamId: WS9-32
dependsOn:
  - 01M739N78T11BR2AA61SZFQ9HJ
order: 3
created: '2026-11-10T17:56:38.425Z'
updated: '2026-11-10T22:12:53.459Z'
---
Spec: [[spec-spaced-panels]], §5.6, §6 unit 6. S11, S20.

Branch `ws9/spaced-panels-shell` from `experiment/ui-2-0`. Merge it back locally (S18). This card can run beside the `PanelHost.vue` chain. Don't touch `PanelHost.vue` from here.

## Scope (spaced mode only. Flush stays exactly as today.)
- `TopMenu.vue`: header background `bg-canvas`, set through the `UHeader` `ui` prop with the `spaced:` variant.
- `BottomBar.vue`: `spaced:bg-canvas`, and drop the `border-t` in spaced mode.
- `windowChrome()` in `src/shared/theme/select.ts:70`: return `surface.canvas` for `background` and `titlebar` when `isSpaced(tokens)`. Both `WindowManager` and `PopoutWindowManager` consume it.
- Pop-outs (S20): `PopoutShell.vue` follows spaced mode with the same rules. Confirm it reaches the same `kleronTheme` computed and `data-panel-spacing` flag. Don't fork it.
- `Welcome.vue`: check it follows.
- Use Nuxt UI utilities only, no scoped CSS.

## Done when
- In spaced mode, the titlebar, header and bottom bar sit on the canvas, in the main window and in pop-outs.
- Flush mode is unchanged.
- `npm run lint && npm run typecheck` is green.
