---
taskId: 01M89X9J0WV5WCGJ79SMAHEKHQ
title: Assemble and validate the homepage against the direction doc
status: todo
priority: high
labels:
  - kleron-site
  - qa
  - a11y
  - performance
workstream: WS39
workstreamId: WS39-12
dependsOn:
  - 01M89X8V1KVE04AJMMGG31PG3N
  - 01M89X8Z34A0PHF6TK2NFTQNMG
  - 01M89X93P0GVZF1J543J12Y60Z
  - 01M89X979P4A0RRZSZV0P99AAV
  - 01M89X9B366WMFJXGBSNRDZJMN
  - 01M89X83JJ8JQMYS20TR6ZV0XK
  - 01M89X8JTQF0R1TDNV9VP1A3JX
effort: medium
order: 122
created: '2026-11-25T17:50:41.689Z'
updated: '2026-11-25T17:50:41.689Z'
---
Repo: **kleron-site**.

## Outcome

The whole page matches [[homepage-direction]] section by section, in both colour modes, and is ready for review.

## Scope

- Walk the section table: order, surface and visual for every row
- Final tone sweep against the doc's rules and the Use/Avoid table in [[direction-positioning-and-design]] §3
- Remove the leftover workflow-loop data and components
- Retire the superseded homepage cards on kleron-site's old local board (W2-7 "Rebuild the homepage on stock Nuxt UI page components" and W2-8 "Rewrite the homepage as the workflow loop"), which this direction replaces

## Acceptance criteria

- Lighthouse accessibility ≥ 95 and no CLS from the dial or images, at mobile and desktop
- Reduced motion: no crossfade and no marquee movement
- Keyboard-only pass through the dial and every link
- Screenshots of both modes at 390 px and 1440 px attached to the review
