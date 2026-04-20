# feat(WS-7): nav polish — close project, kill terminals, tab routing guards

**Branch:** `phase1/nav-polish` → `main`

## Summary

- **Close Project**: File menu "Close Project" item calls `closeProject()` and routes to `/welcome`; disabled when no project open
- **Kill terminals on close**: `useTerminalStore.killAll()` kills all running PTY processes and clears tab state; `useAppStore.closeProject()` calls it before clearing project state
- **View tab guards**: SPEC/CHAT/CODE tabs are a reactive computed — `disabled: true` and no `to` binding when `currentProject` is null; route guard in `router.ts` already covers all three project routes

## What This Unlocks

Completes Phase 1 WS-7. The app now handles project lifecycle cleanly end-to-end: open a folder, work, close it, and return to a clean Welcome screen with no orphaned PTY processes or broken navigation state.

## Notes

- `killAll()` only sends `terminalKill` for tabs with `status === 'running'` — already-exited tabs are skipped
- Tab `disabled` state also removes the `to` binding so `UNavigationMenu` doesn't navigate on click even if the disabled style is overridden
- Settings route (`/settings`) still hides the center tab bar entirely (not the same as disabled project tabs)
- Router guard was already correct — `PROJECT_ROUTES = ['/', '/chat', '/code']` covers all three

## Test Plan

- [ ] `npm run dev` launches without errors
- [ ] Open a project folder → SPEC/CHAT/CODE tabs active and navigable
- [ ] File → Close Project routes to `/welcome`, clears project state
- [ ] File → Close Project disabled/greyed out when no project open
- [ ] With terminal tabs open, Close Project kills all PTYs (no orphaned processes in main process)
- [ ] Terminal tab store empty after project close
- [ ] On Welcome screen, SPEC/CHAT/CODE tabs visible but disabled — clicking does nothing
- [ ] Navigating directly to `/`, `/chat`, or `/code` without a project redirects to `/welcome`

## Changes

| File                                      | Change                                                                                                            |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `src/renderer/src/components/TopMenu.vue` | Close Project in File menu; `modes` as computed with disabled state; center slot shown on all non-settings routes |
| `src/renderer/src/stores/terminal.ts`     | Add `killAll()` action                                                                                            |
| `src/renderer/src/stores/app.ts`          | `closeProject()` calls `killAll()` before clearing state                                                          |
