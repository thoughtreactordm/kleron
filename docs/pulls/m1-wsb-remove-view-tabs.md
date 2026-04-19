# Remove view tabs from header

**Branch:** `m1/wsb-remove-view-tabs`
**Card:** https://www.notion.so/344735a359b281c2b3b4eb61c527fa32
**Phase:** M1 — The Pivot (WS-B: Panel Foundation)

## Summary

Strips the legacy route-based navigation system now that the dockview panel system handles all feature surfaces. Also fixes a pre-existing bug where dockview panels crashed due to missing Nuxt UI provider context.

- **Router stripped** — Removed all routes except `/welcome` and `/settings`. Deleted the `PROJECT_ROUTES` beforeEach guard since those routes no longer exist. The catch-all redirects to `/welcome`.
- **Orphaned route references cleaned** — Replaced `router.push('/')` with `router.push('/welcome')` in all project-open handlers (App.vue, TopMenu.vue, Welcome.vue). Removed `router.push('/code')`, `router.push('/review')`, and `router.push('/version-control')` from 8 files (FileTreeNode, CommandPalette, Timeline, VersionControl, ReviewTab, useFileOpen, reviewBridgeHandler). Removed unused `useRouter` imports.
- **Version Control button wired to panel** — TopMenu and BottomBar git buttons now toggle the dockview git panel instead of navigating to the `/version-control` route.
- **Dockview provider injection fix** — Created `DockviewProviders.vue` wrapping `ConfigProvider` + `TooltipProvider` from reka-ui. Applied to all panel wrappers and PanelPlaceholder. Fixes `TooltipProviderContext not found` crash caused by dockview mounting panels in an isolated Vue render tree.

## Files Changed

- `src/renderer/src/router.ts` — Stripped to /welcome, /settings, catch-all; removed PROJECT_ROUTES guard
- `src/renderer/src/App.vue` — Changed project-open navigation from `/` to `/welcome`
- `src/renderer/src/components/TopMenu.vue` — Project-open nav to `/welcome`; git button toggles dockview panel
- `src/renderer/src/components/layout/BottomBar.vue` — Git click toggles dockview panel instead of routing
- `src/renderer/src/composables/useFileOpen.ts` — Removed all router navigation and useRouter import
- `src/renderer/src/components/FileTreeNode.vue` — Removed router.push('/code') and router.push('/review')
- `src/renderer/src/components/CommandPalette.vue` — Removed router navigation for file open
- `src/renderer/src/components/Timeline.vue` — Removed router.push('/review') calls
- `src/renderer/src/views/VersionControl.vue` — Removed router.push('/review')
- `src/renderer/src/components/review/ReviewTab.vue` — Removed router.push('/version-control')
- `src/renderer/src/reviewBridgeHandler.ts` — Removed useRouter import and router.push('/review')
- `src/renderer/src/views/Welcome.vue` — Project-open navigation changed to `/welcome`
- `src/renderer/src/components/panels/DockviewProviders.vue` — New: wraps ConfigProvider + TooltipProvider
- `src/renderer/src/components/panels/FileExplorerPanel.vue` — Wrapped in DockviewProviders
- `src/renderer/src/components/panels/TerminalPanel.vue` — Wrapped in DockviewProviders
- `src/renderer/src/components/panels/TimelinePanelWrapper.vue` — Wrapped in DockviewProviders
- `src/renderer/src/components/panels/GitPanel.vue` — Wrapped in DockviewProviders
- `src/renderer/src/components/layout/PanelPlaceholder.vue` — Wrapped in DockviewProviders

## Test Plan

- [ ] Open the app with no project — verify /welcome page renders correctly
- [ ] Open a recent project from Welcome — verify panels render (explorer, chat, terminal, timeline)
- [ ] Switch layout presets (Planning, Building, Debugging, Review) — verify panels rearrange correctly
- [ ] Click git branch button in header — verify git panel toggles open/closed
- [ ] Click git branch in bottom bar — verify git panel opens and activates
- [ ] Navigate to Settings and back — verify panels restore
- [ ] Open DevTools console — verify no TooltipProviderContext or route-related errors
- [ ] Verify build passes cleanly with `npm run build`
