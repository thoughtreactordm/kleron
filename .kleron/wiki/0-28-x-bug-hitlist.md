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
  - Bugs mentioned in codebase-audit-2026012.md
  - When model names change while the model selector popover is open, the length of the name pushes our decorative tab/button outwards but the swoop visual element does not follow in suit, causing the UI to look broken and disjointed (will provide screen clips of bug visuals)
  - Fix awkward highlight/outline for around active chat
  - Delegate language in settings only focuses on "cheaper models" - models can call delegates from any model or request they be smart routed, so this language is incomplete and undersells the features and settings they are associated with
  - App section under Squad settings should be generalized and moved to the General tab
  - Richer tool cards in Gemini chats - more like Claude? Currently a lot of some_tool and mcp__xzy_tool strings in the cards while Claude parses them into more UI friendly representations and provides additional details - a limitation of ACP/ or Antigravity over ACP?
  - Gemini can't hit workspace folders
  - Pressing up to move typing cursor in chat prompt cycles up to previous input; we need to skip cycling up unless we are on the top line of the input