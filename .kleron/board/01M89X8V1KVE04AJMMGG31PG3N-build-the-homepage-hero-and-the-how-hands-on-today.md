---
taskId: 01M89X8V1KVE04AJMMGG31PG3N
title: Build the homepage hero and the "How hands-on today?" dial
status: todo
priority: high
labels:
  - kleron-site
  - hero
  - interaction
  - a11y
workstream: WS39
workstreamId: WS39-7
dependsOn:
  - 01M89X7WPFAG46NS63RCQM46Q0
  - 01M89X8ETKV9AAJDDNPCYXPRTE
effort: high
order: 117
created: '2026-11-25T17:50:18.160Z'
updated: '2026-11-25T18:02:00.241Z'
---
Repo: **kleron-site**.

## Outcome

The hero from [[homepage-direction]]: title, description, Download and Read the docs links, and an interactive dial that swaps the hero visual between the four stops.

## Scope

- A segmented control labelled "How hands-on today?" with By hand, Side by side, Hand it off and Step away. It starts on **Side by side**
- Each stop shows its one-line caption and swaps real UI through `ProductShot`. Every stop leads with a **full-window capture** (`DialStop.shot`) at hero scale, bleeding off the right edge like the current Hub hero, with its optional `crops` layered over it as close-ups (e.g. the plan card and permission prompt over the Side by side window, the Changes card over the Hand it off window). The crops alone were too small to carry the hero
- Until WS39-6 lands, Side by side and Hand it off use the `agentic` and `default` captures as stand-ins; `pages/index.vue` shows the Hub in the meantime
- Each stop name also links to its section further down the page
- Crossfade between visuals, skipped under `prefers-reduced-motion`
- Real captures only, no CSS mockups

## Acceptance criteria

- Keyboard operable (arrow keys move between stops) with proper radiogroup or tablist semantics, and a visible focus ring
- No layout shift when the visual swaps (reserve the aspect ratio)
- Works without JS: the default stop renders server-side
