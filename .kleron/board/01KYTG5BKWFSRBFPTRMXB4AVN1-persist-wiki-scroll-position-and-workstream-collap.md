---
taskId: 01KYTG5BKWFSRBFPTRMXB4AVN1
title: Persist wiki scroll position and workstream collapse state
status: in-review
priority: medium
labels:
  - renderer
  - wiki
  - kanban
  - ux
workstream: WS16
workstreamId: WS16-10
effort: low
order: 1
created: '2026-07-30T21:51:19.675Z'
updated: '2026-08-21T18:48:29.374Z'
---
**Agent:** _tbd_ (effort: low) · two small "it forgot where I was" papercuts, one card.

**Goal:** Coming back to a wiki doc puts you where you left off, and collapsed workstream groups stay collapsed across reloads.

### Current state (verified)
- **Wiki**: no scroll save/restore anywhere in `WikiPanel.vue` / `WikiReadView.vue`. `WikiReadView` is keyed `read:${currentPath}`, so changing docs **remounts** it — scroll resets by construction, and any restore has to happen after that remount.
- **Workstreams**: `KanbanStreamsView.vue:526` — `const collapsed = ref<Set<string>>(new Set())`, with `toggle` at `:533` and a collapse-all at `:542`. Purely component-local; gone on unmount.
- **Precedent to follow**: the streams view already persists sibling view state through settings keys — `workstreams.streamsColumns`, `workstreams.streamsSort`, `workstreams.streamsPinning` (`shared/settings/types.ts:454-458`). Collapse state belongs right next to them.
- For wiki scroll, `localStorage` keyed by project is the established pattern for transient per-project view state (`CommandPalette.vue:188` `recentsKey(projectPath, mode)`; `layout.ts:209`). Scroll offsets are not user *settings* and should not bloat the settings schema.

### Scope
- **Workstream collapse** → new settings key `workstreams.streamsCollapsed: string[]`, added to `shared/settings/schema.ts` / `types.ts` / `defaults.ts` / `metadata.ts`, and wired into the settings UI + `useSettingsSearch` per the standing policy (schema alone does not surface a control). Read on mount, write on toggle and on collapse-all.
- **Wiki scroll** → a per-project, per-doc map in `localStorage` (bounded — cap the number of remembered docs, e.g. 100 most recent, so it doesn't grow forever). Save on scroll (throttled ~150ms), restore after the keyed remount and after content render, not on `mounted` — restoring before the markdown has laid out will land at the wrong offset or at 0.
- Restore must be silent: no visible jump-then-scroll. If that can't be achieved cleanly, restore before paint (`nextTick` + the scroll container's own layout) rather than animating.
- Both halves clear on project switch — coordinate with the project-switch teardown card so this doesn't become another stale-state leak.

### Verify
- Scroll a long wiki doc, switch to another doc and back → same position. Reload the app → same position. Switch projects → no leakage of the other project's offsets.
- A doc whose content changed length still restores sanely (clamped, not thrown off the end).
- Collapse two workstream groups, reload → still collapsed. Collapse-all / expand-all persists too.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Independent of the other WS16 cards except for the project-teardown coordination. Verify in the GUI from the main checkout ([[runs-app-from-main-checkout]]). Branch `ws16/persist-view-state`. Push → in-review.
