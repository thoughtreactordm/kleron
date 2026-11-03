---
taskId: 01M3HZE76VSX7W561T13XFJNR7
title: >-
  Heroicons fetched from Iconify at runtime are blocked by CSP in prod; raw icon
  URL leaks into the UI
status: in-review
priority: medium
labels:
  - bug
  - production-only
  - csp
  - icons
triageKind: bug
order: 0
created: '2026-09-27T17:43:37.947Z'
updated: '2026-11-03T22:13:30.610Z'
---
Found in prod-build QA (B0 main 0.23.2, 2026-09-27). Diagnostics: `%APPDATA%/Kleron/logs/diagnostics.jsonl`; the findings were checked against the log by a second model (gemini-3.8-high).

### Symptoms
In S4, text in the bottom-left corner of the window showed `…icate%2Cdocument-plus%2Cfolder-open%2Cinformation-circle%2Cmagnif…`, and those icons were missing.

### Evidence
`17:19:11.311Z` to `17:19:11.313Z`: 6 errors, a "Connecting to … violates … connect-src" and "Fetch API cannot load" pair for each of `api.iconify.design`, `api.unisvg.com` and `api.simplesvg.com`:
`https://api.iconify.design/heroicons.json?icons=arrow-down-tray%2Carrow-uturn-left%2Carrow-uturn-right%2Cclipboard%2Ccog-6-tooth%2Cdocument-duplicate%2Cdocument-plus%2Cfolder-open%2Cinformation-circle%2Cmagnifying-glass%2Cscissors%2Cx-circle`
The CSP is `connect-src 'self' blob: https://pokeapi.co https://api.open-meteo.com https://api.giphy.com`. The fetch comes from `index-CZ4Xm1m-.js:70232`. The icon set (clipboard, scissors, undo/redo, duplicate…) looks like an editor or context menu.

### Suspected cause
A component uses an `@iconify/vue` `<Icon icon="heroicons:…">` without the heroicons collection bundled or registered offline, so it falls back to the Iconify API. The log doesn't show how the URL text ended up on screen; that part is inferred.

### Acceptance
- [ ] Heroicons used in the renderer are bundled (via `addCollection` or offline icons), so the packaged app makes no Iconify API calls.
- [ ] A prod-build check fails if any `api.iconify.design` request is made.
- [ ] No raw icon URL text is drawn in the UI.
