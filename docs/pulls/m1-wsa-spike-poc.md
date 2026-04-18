# Build minimal PoC with 3 panels in left/center/right slots

**Branch:** `m1/wsa-spike-poc`
**Card:** https://www.notion.so/344735a359b281d0bdd1d4a1354fdb30
**Phase:** M1 — The Pivot (WS-A: Panel Spike)

## Summary

Proves the recommended docking library (`dockview-vue`) can carry the M1 command-center layout — three panels docked left/center/right with drag-and-dock between slots and tab stacking — all native Vue with no iframe hacks.

- **Dockview-vue dependency + route** — Adds `dockview-core` and `dockview-vue` at v5.2.0, wires `/spike/panels` as a stand-alone route so the PoC runs without touching any real project state.
- **Three-slot layout** — `SpikeHost.vue` seeds Explorer (left), Chat (center, added right of Explorer), Terminal (right, added right of Chat), then stacks Timeline on the Terminal group to demonstrate tab stacking in a single slot.
- **Panel extraction** — Each panel lives in its own file under `spike-panels/` and renders via a shared `SpikePanelBody.vue` shell that shows a label, a hint, and the drag-and-drop checklist. Keeps `SpikeHost.vue` focused on layout, not content.
- **`dockview-theme-allurbase` theme** — Replaces the bundled `dockview-theme-dark` with a custom `DockviewTheme` whose `--dv-*` vars map onto Nuxt UI semantic tokens (`--ui-bg*`, `--ui-text*`, `--ui-border*`). Covers the full tab state matrix (active/inactive group × active/inactive tab), sashes, drag-over feedback, hover, focus, and dragging. Inline comments document why specific selector chains are needed to outrank dockview's 5-class state rules.
- **OS accent-color lockout** — Pins `color-scheme`, `accent-color`, `::selection`, and `:focus-visible` on `.spike-host` so Windows/Electron doesn't leak the OS accent (typically bluish-purple) through unstyled dockview elements.
- **Dockview base CSS moved to `main.css`** — The `dockview-vue/dist/styles/dockview.css` import sits alongside `tailwindcss` and `@nuxt/ui` so cascade resolution is global and predictable.

## Files Changed

- `package.json`, `package-lock.json` — Add `dockview-core@^5.2.0` and `dockview-vue@^5.2.0` to dependencies.
- `src/renderer/src/router.ts` — Register `/spike/panels` route mounting `SpikeHost.vue`.
- `src/renderer/src/assets/main.css` — Import `dockview-vue/dist/styles/dockview.css` globally.
- `src/renderer/src/components/layout/SpikeHost.vue` — PoC host: registers the four panel components, seeds the layout via `api.addPanel` on ready, and owns the `dockview-theme-allurbase` token bridge.
- `src/renderer/src/components/layout/SpikePanelBody.vue` — Generic panel shell (label, hint, drag-checklist) consumed by the four panel components.
- `src/renderer/src/components/layout/spike-panels/ExplorerPanel.vue` — Left-slot panel.
- `src/renderer/src/components/layout/spike-panels/ChatPanel.vue` — Center-slot panel.
- `src/renderer/src/components/layout/spike-panels/TerminalPanel.vue` — Right-slot panel.
- `src/renderer/src/components/layout/spike-panels/TimelinePanel.vue` — Stacked tab in the right slot (proves tab stacking).

## Test Plan

- [ ] Navigate to `/spike/panels`; verify three panels render with Explorer on the left, Chat in the center, Terminal on the right, and a Timeline tab stacked on the Terminal group.
- [ ] Drag the Explorer tab into the Chat group's tab strip; verify it stacks as a second tab.
- [ ] Drag the Chat tab onto the right edge of Terminal; verify a new slot is created and Chat moves into it.
- [ ] Click the Timeline tab in the right slot; verify it activates without displacing Terminal and the two tabs swap foreground correctly.
- [ ] Confirm tab colors, sash hover, and drag-over feedback use Nuxt UI tokens (no stock dockview gray or OS accent blue/purple leaking through).
- [ ] Confirm `:focus-visible` on a tab shows a neutral outline (not the OS accent).
- [ ] Confirm the PoC runs in Electron with no iframes and no console errors.
- [ ] `npm run lint` produces no new errors in `SpikeHost.vue`, `SpikePanelBody.vue`, or `spike-panels/**`.
- [ ] `npm run build` succeeds.
- [ ] Confirm `m1/wsa-spike-poc` is pushed to origin and visible for review.
