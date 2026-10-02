---
taskId: 01M3DPDAJY73JKQW25YXBVQ1H7
title: 'window: reloading a production window (Ctrl+R) leaves it permanently grey'
status: done
priority: high
labels:
  - bug
  - renderer
  - main-process
  - router
  - production-only
order: 25
created: '2026-09-26T01:48:53.708Z'
updated: '2026-09-27T21:49:53.540Z'
---
**In any build that loads the renderer from disk (`npm run start`, packaged installs), reloading the main window shows a blank grey window that never recovers. The app has to be quit and restarted. Dev is unaffected.**

Reported 2026-09-26 01:44 (Stephen): pressed Ctrl+R in `npm run start`; the window went grey and stayed grey.

## Evidence (`%APPDATA%\Kleron-dev\logs\diagnostics.jsonl`)

```
01:44:59.386 window:navigation   main frame navigation started  url=file:///welcome
01:44:59.437 window:did-fail-load ERR_FILE_NOT_FOUND (-6)       url=file:///welcome
01:44:59.437 console  electron: Failed to load URL: file:///welcome with error: ERR_FILE_NOT_FOUND
01:44:59.439 page:unload
01:44:59.445 window:did-finish-load file:///welcome   (Chromium's error page, no app)
(no page:load until the app was restarted at 01:45:43)
```

## Cause

- `src/main/window/WindowManager.ts:267`: production loads `loadFile(.../renderer/index.html)`, so the page's URL is `file:///C:/…/out/renderer/index.html`.
- `src/renderer/src/router.ts:4`: the router uses `createWebHistory()`, which writes the route into the URL path.
- `router.ts:7`: the catch-all route redirects every unknown path to `/welcome`. At startup, the path `/C:/…/index.html` matches the catch-all, so **within a moment of launch the window's URL becomes `file:///welcome`**. Later `router.push('/welcome')` calls (App.vue, TopMenu.vue, Welcome.vue) do the same.
- A reload asks for `file:///welcome`, which doesn't exist on disk, so the page fails to load and nothing brings it back.
- Dev works because Vite's dev server answers every path with `index.html`.

This means **every** production reload fails, not just some. That covers Ctrl+R and a crash-recovery reload. The diagnostics auto-reload (`install.ts:408`) is dev-only, so it isn't affected today.

## Fix

1. **Use hash history:** `createWebHashHistory()` in `router.ts`. The URL becomes `index.html#/welcome`, and a reload loads `index.html` again and restores `/welcome`. This is the standard setup for Electron apps loaded with `loadFile`, and it works the same in dev (`http://localhost:5173/#/welcome`).
   - Checked: nothing reads `location.pathname`. The external-link handler (`main.ts:32`) compares `location.origin`, which the hash doesn't change. Popouts read `?popout=` from `location.search` (`main.ts:47`) and don't mount the router; a query string before the hash is unaffected.
2. **Recover from a failed load (defence in depth).** In `WindowManager`, when the main window's main frame fails to load a `file:` URL (`did-fail-load`, `isMainFrame`, not the renderer's `index.html`), call `loadFile(index.html)` again. Log it, and try at most once per failure so it can't loop. Any future bad `file:` URL then comes back to the app, not a grey window.

`createMemoryHistory()` isn't recommended: it would also fix the grey window, but a reload would lose the current route.

## Test

- **Unit:** the router is created with hash history (or: after `router.push('/welcome')`, `location.hash === '#/welcome'` and `location.pathname` is unchanged), if it can be set up in the existing Vitest environment.
- **Live, production (`npm run build && npm run start`):**
  1. After launch, press Ctrl+R: the app reloads normally.
  2. Open a project, go back to the welcome screen, and press Ctrl+R: the app reloads normally.
  3. Pop out a panel and reload the popout: it still shows its panel.
  4. The log shows `page:load` after each reload and no `window:did-fail-load`.
- **Live, dev:** the same reloads still work, and HMR still works.
- **Packaged (`npm run build:unpack`):** one Ctrl+R check.

## Verification

`npm run lint && npm run typecheck`, `npx vitest run src/renderer`.
