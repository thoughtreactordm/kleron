---
title: '0.29.0 Bug fixes, tweaks, and QoL'
created: '2026-12-10T23:23:04.981Z'
updated: '2026-12-11T02:16:00.000Z'
---
# 0.29.0 Bug fixes, tweaks, and QoL

> **Specs & Workstreams (cut 2026-12-10):**
> - **WS56 (0.29.0 Bug Fixes, Tweaks & QoL):** [[spec-0-29-0-qol-and-fixes]] — 10 cards (`WS56-1..10`)
> - **WS57 (Agents Panel 3.0):** [[spec-agents-panel-3]] — 6 cards (`WS57-1..6`)
> - **WS58 (Model Picker Upgrades):** [[spec-model-picker-upgrades]] — 4 cards (`WS58-1..4`)
> - **WS59 (Delegate Tribunal):** [[spec-delegate-tribunal]] — 6 cards (`WS59-1..6`)
> - **WS60 (Familiar Polish 2.0):** [[spec-familiar-polish-2]] — 6 cards (`WS60-1..6`)

 - Saving new wiki articles is bugged; the just save as Untitled and do not get added to the recent list; they are saved properly and can be reopended with the right formatting in place
 - Inner panel tabs shift when they are clicked through
 - The "Edited N files..." and other random blurps to include at the end of the active chat as a busy indicator needs to be brought into the modern era, providing more contextual information; additionally the editing files thing has never worked, it should be axed
 - Auto Open Triage is a dead setting
 - Audit settings for dead settings
 - Panel tabs overflow tabs dropdown is fully transparent and not styled via Nuxt UI
 - Keyboard shortcut pass; no Mac friendly binds
 - Magic keyboard, 86% keyboards get screwed on several binds
 - Settings: Kanban -> Card Properties looks like ass; needs visual overhaul
 - Bug and error reporting mechanism; attach Report button to error toasts that can add the relevant info and leverage an agent chat to submit the issue to GitHub
 - Agent diagnosis: agent can read logs and try to diagnose bugs from a fork and submit them for PR with linked issue
 - Preview panel URL is busted; doesn't change on navigation arrow
 - On a fresh version of the app the app mode changes to Chat from Editor and sometimes Editor from Chat regardless of what the space had saved
 - Press escape should close the kanban split

## Enhancements - need more exploration & design interviews
### Agents Panel 3.0
   - Create groups to hold long running chats and keep them pinned to the top; drag to organize them; collapse them to de-clutter; groups can be assigned a Lucide Icon or Emoji for more signfying
   - Opening chats from a group will open them in the same panel group; open all chats from a group at once
   - Chats can create groups and add themselves to them
   - Visual upgrade for Chat/Conversation sidebar that also features the same groups as Agents; no longer pushed the chat - opens over top, and closes upon selection of a chat (carries over to Hub, of course)

### Model Picker upgrades
 - New top page for "Favorite" and "Recent" models; UX to favorite them
 - Re-order or hide brands

### Delegate Tribunal
 - At the end of a turn or targetted convo or Familiar job, delegate to 2 to 6 custom adversarial agents to grill the chats outcomes, impementations, etc
 - Encapsulate in a fully embedded chat component that live summarizes the tribunals musings and then provides all of their breakdowns with the context for the original agent to digest and respond to automatically upon completion

### More Familiar Polish
 - Chat still doesn't feel conversational enough; the familiar still appears to just be sharing a card of information and not a message, both visually and in content;
 - Familiar avatars across the board are too small; they are losing detail and come across pixelated; where they cannot be resized well, we need to utilize the cropped in circular icons we develped out in the mocks
 - The Spaces side rail may need to be made larger to allow for more detailed familiar avatars; definitely going to need some iteration
 - Bots should already be able to make Kleron artifacts and wikis; but we should give them the ability to "store" them in their own library, so they become the manager of those docs or artifacts