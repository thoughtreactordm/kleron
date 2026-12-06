---
title: 0.28.x+ Bug Hitlist
created: '2026-12-05T07:43:40.029Z'
updated: '2026-12-05T07:43:40.029Z'
---
# 0.28.x+ Bug Hitlist
 - Cannot pin kanban card to chat from popout window - true for other pins in popout windows?
 - A chat from one space opened in another (pretty sure it was from Open job in familiar thread popover)
 - UI Scale causing custom popovers and tab swoops to misalign and break
 - If a wiki panel is open and we open a wiki article from the command palette, an empty wiki panel will open up, but the selected article will open in the panel that was already open; this also happened with terminal being opened from the check failure button - so probably endemic to an extent
  - Quickly switching between warm spaces that both have CDP previews or artifacts running is crashing preview panel
  - Opening new/empty JSON file throws "Invalid JSON" error
  - Next/Previous panel group keyboard shortcut throws parentElement error
  - Need a way to view/pause/stop parked Familiar jobs
  - Bugs mentioned in codebase-audit-2026012.md
  - When model names change while the model selector popover is open, the length of the name pushes our decorative tab/button outwards but the swoop visual element does not follow in suit, causing the UI to look broken and disjointed (will provide screen clips of bug visuals)
  - Fix awkward highlight/outline for around active chat
