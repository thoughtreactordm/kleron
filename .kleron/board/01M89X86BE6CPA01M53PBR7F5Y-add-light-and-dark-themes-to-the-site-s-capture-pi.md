---
taskId: 01M89X86BE6CPA01M53PBR7F5Y
title: Add light and dark themes to the site's capture pipeline
status: in-review
priority: high
labels:
  - kleron-site
  - capture
  - light-mode
workstream: WS39
workstreamId: WS39-4
effort: medium
order: 3
created: '2026-11-25T17:49:56.972Z'
updated: '2026-11-25T18:49:13.343Z'
---
Repo: **kleron-site**.

## Outcome

`tools/capture/shoot.mjs` can shoot Kleron in either theme, and the exports and manifest carry both. Step 3 of the light mode plan in [[homepage-direction]].

## Scope

- Add `--theme light|dark` to `shoot.mjs`, which hard-codes dark at around line 317
- Export `<key>-light-<w>` variants (AVIF as now) next to the dark ones
- Add the light variants to `app/data/screenshots.json` in the shape `ProductShot` reads
- The contact sheet can show either theme

## Acceptance criteria

- One command shoots both themes
- Dark exports are byte-for-byte unchanged when only light is re-shot
