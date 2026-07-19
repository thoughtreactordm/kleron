---
taskId: 01KV8HJZCZC1ASZ3YR2RVDFC4S
title: 'Normalize in-panel sub-tabs to UTabs (Wiki-styled, close always visible)'
status: backlog
priority: low
labels:
  - renderer
  - tabs
  - ui
workstream: WS9
workstreamId: WS9-5
effort: medium
order: 7
created: '2026-06-16T15:42:49.247Z'
updated: '2026-06-16T15:42:49.247Z'
---
**Agent:** _tbd_ (effort: medium) · Migrate all in-panel sub-tabs (mix of Nuxt UI `UTabs` + custom) to `UTabs`, styled like the Wiki tabs but with the **close icon always visible** (fix Wiki's hide-on-unfocused flaw).

**Goal:** Unified in-panel tab UI across Editor/Terminal/Wiki/Markdown using `UTabs` with consistent themed/rounded styling and an always-visible close button. In-panel sub-tabs only (Dockview group tabs out of scope).

### Scope
- **Editor:** `src/renderer/src/components/panels/EditorPanel.vue:5-52` — already `UTabs`; verify close visibility (`:21-29`).
- **Terminal:** find the terminal tab bar component (likely custom); migrate to `UTabs`.
- **Wiki:** `src/renderer/src/components/panels/wiki/WikiTabBar.vue:1-73` — custom; close button hidden on unfocused (`:28`, opacity toggle `:37`). Refactor to `UTabs` with close always visible.
- **Markdown:** if it has sub-tabs, migrate.
- Apply Wiki styling (themed/rounded) via `UTabs` `:ui` config or shared class.

### Verify
- All in-panel sub-tabs use `UTabs`; close always visible; consistent look; select/close/middle-click work.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
None. Push → in-review. Context: [[pre-1-0-backlog-triage]].
