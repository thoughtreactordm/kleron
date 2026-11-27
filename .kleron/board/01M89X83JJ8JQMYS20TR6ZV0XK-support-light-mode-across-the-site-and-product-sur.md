---
taskId: 01M89X83JJ8JQMYS20TR6ZV0XK
title: Support light mode across the site and product surfaces
status: in-review
priority: high
labels:
  - kleron-site
  - theme
  - light-mode
workstream: WS39
workstreamId: WS39-3
effort: medium
order: 13
created: '2026-11-25T17:49:54.126Z'
updated: '2026-11-25T18:13:59.423Z'
---
Repo: **kleron-site**.

## Outcome

The site follows the system colour mode, and the product surfaces have real light values. Steps 1, 2 and 4 of the light mode plan in [[homepage-direction]].

## Scope

- `nuxt.config.ts`: default the colour mode to `system` instead of forced dark
- `main.css`: give the `--kl-*` product-surface tokens light values under `:root`, and keep the dark values under `.dark`
- Remove the forced `dark` class from `WorkspacePanel.vue`
- `ProductShot.vue`: pick the `-light` or dark variant from `useColorMode()`, falling back to dark while the light captures don't exist yet
- A colour mode toggle in `SiteHeader` if there isn't one

## Acceptance criteria

- No flash of the wrong theme on load
- Every page (home, download, docs) checked in both modes
