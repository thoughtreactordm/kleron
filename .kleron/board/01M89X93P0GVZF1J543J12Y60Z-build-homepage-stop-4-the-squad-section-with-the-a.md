---
taskId: 01M89X93P0GVZF1J543J12Y60Z
title: 'Build homepage stop 4: the Squad section with the avatar marquee'
status: todo
priority: high
labels:
  - kleron-site
  - sections
  - squad
  - motion
  - a11y
workstream: WS39
workstreamId: WS39-9
dependsOn:
  - 01M89X7WPFAG46NS63RCQM46Q0
  - 01M89X8ETKV9AAJDDNPCYXPRTE
  - 01M89X80BEBYZ57S8T5H62RA2G
effort: high
order: 119
created: '2026-11-25T17:50:27.005Z'
updated: '2026-11-25T17:50:27.005Z'
---
Repo: **kleron-site**.

## Outcome

Section 5 of [[homepage-direction]]: "Delegation, with oversight" on a dark stage with a slow avatar marquee behind it.

## Scope

- Background: three rows of ~28 generated avatars at ~4% opacity, scrolling slowly in alternating directions. `aria-hidden`, paused under `prefers-reduced-motion`. No Familiar named in the foreground
- Body, the "What they're for" outcome chips (from the built-ins' outcome lines), and the `crop-squad` capture
- "Make your own" only if the claims card confirms the drafting UI ships
- "Lines it won't cross" feature grid: hard lines, asks before it matters, limits you set, answer from anywhere
- The note: off by default, part of Advanced mode

## Acceptance criteria

- No event-trigger claims (CI failed, PR activity and release tags are P3 in `builtIns.ts`)
- The marquee costs nothing noticeable: CSS transform animation only, no layout thrash, and it stops when off-screen or under reduced motion
- Avatars come from the real generator, not hand-drawn stand-ins
