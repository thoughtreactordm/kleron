---
title: Hub 2.0 Bugs and Refinement
created: '2026-12-31T17:21:27.054Z'
updated: '2026-12-31T17:21:27.054Z'
---
# Hub 2.0 Bugs and Refinement
## Hub related
 - Bottom bar is rendered invisibly on the hub, but its elements (widgets, etc) are still interactive
 - Familiar avatar in Hub Side chat is overlapping/being overlapped by chat elements -> the scroll fde at the bottom might need increased to compensate
 - Vault needs acces surface from Spaces Strip from within a Space (joined tab popover?)
 - Collapsing sections in Hub Sidebar need transition animtions, too snappy/janky
 - Collapsing section "caret" icons need to be on the right hand side across all surfaces in the Hub Sidebar; this also should extend to the slim variant of the Agents panel, as they share a heirarchial structure
 - Horizontally resize sidechat
 - Is there a creative way to keep sidechat and collapsing sidebar from pushing hub chat in either direction - eg, having it be fixed in the center but still responsive enough that collapsing the sidebar, resizing, or collapsing the sidechat doesn't cause dramatic layout shift until we get to slimmer widths where overlap/crunch can happen
 - Thumbnails and better icons for items in Vault
 - Dragging Vault items for pinning, as well
 - Overscrolls on the hub side bar (top and bottom) should fade, the hard edge between the headers and footers is off putting
 - Smoother transitions between opening/switching main chats in the hub (no chat/new chat <-> new project/existing chat or mission)
 - Why no model selection in sidechats for spaces?


 ## Broader Tweaks/Changes
 - Familiar chat still doesn't feel like a conversation/exchange -> still feels like a dumping ground
 - Slideovers and modals come off as dull when Glass is enabled; should we darken their containers or the cover they reside on? This doesn't appear to affect Light mode nearly as much as dark
 - Settings descriptions across all settings are too verbose, sloppy AI copy, and just add noise; we need to have both better settings names that can alleviate the need for a secondary descriptor, then shorten those discriptors and relegte them to an accessible (?) style tooltip or something to reduce the clutter and visual overwhelm on settings pages
   - The same can be said about errors, warnings, info alerts around the settings surfaces - they are inconsistent visually, take up differing amounts of space, use overly verbose copy, and when they are not initially visible, their entrance is janky or causes layout shift
 - Move Rolodex to left side to keep it from pushing scroll bars - rename it to Radar/Chat Radar, due to Rolodex being a trademark