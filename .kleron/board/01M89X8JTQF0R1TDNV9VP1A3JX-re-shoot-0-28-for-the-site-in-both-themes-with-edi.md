---
taskId: 01M89X8JTQF0R1TDNV9VP1A3JX
title: >-
  Re-shoot 0.28 for the site in both themes, with Editor Mode and the Squad
  avatars
status: todo
priority: high
labels:
  - kleron-site
  - capture
  - screenshots
  - '0.28'
workstream: WS39
workstreamId: WS39-6
dependsOn:
  - 01M89X86BE6CPA01M53PBR7F5Y
effort: medium
order: 116
created: '2026-11-25T17:50:09.748Z'
updated: '2026-11-25T18:01:55.976Z'
---
Repo: **kleron-site** (shoots this app).

## Outcome

Every shot the new homepage uses exists in light and dark against Kleron 0.28, including the new ones [[homepage-direction]] asks for. Step 5 of its light mode plan.

## Scope

- **Editor Mode capture** for By hand and the hero's first stop: no chat in the middle, panels arranged, editor, terminal and git visible. Check whether the existing `editor` key already is this; if it is, re-shoot it rather than adding a duplicate
- **Full-window Side by side capture** for the hero dial: a chat in the middle showing a plan card and a permission prompt, at the same 1440×900 framing as `hub`. Each dial stop now leads with a full-window `shot` and layers crops over it, because the crops alone are too small to carry the hero. `app/data/homepage.ts` uses `agentic` as a stand-in until this exists
- **Full-window Hand it off capture** for the hero dial: the Kanban board with a card in progress beside a chat ending in a Changes card (Apply, keep or discard), same framing. The stand-in is `default`
- Re-shoot `crop-plan`, `crop-permission`, `crop-kanban`, `crop-changes`, `crop-squad`, `hub`, `crop-spaces`, `crop-needs-you` and `crop-history` in both themes
- Export ~84 generated Familiar avatars for the Squad marquee (three rows of ~28), small, as one sprite or a set of small files
- Alt text for any new key, then swap the stand-ins in `hero.dial.stops` for the new keys
- Approve the contact sheet with the owner

## Acceptance criteria

- Real CDP captures only, no CSS mockups
- Fixture data reads as a believable project, with no personal details
- All four dial stops have a full-window capture at the same aspect ratio, so the hero doesn't shift when the dial swaps
