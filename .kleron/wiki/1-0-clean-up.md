---
title: 1.0 Clean Up
created: '2026-07-30T21:26:16.052Z'
updated: '2026-07-30T21:26:16.052Z'
---
# 1.0 Clean Up

 - CI/Distribution: Github Actions?
 - Pop-out Panels need to implement the Command Palette
 - **Command Palette QoL**
   - Search Wiki
   - Search Kanban Cards
   - Search Artifacts
   - Start/Pause/Stop Loops
 - Chat Command Bar is not isolated per chat - Eg. change model in one chat window and the dropdown or setting will change across all
 - **Preview Panel Upgrades**
   - Tighter coupling with agents via Runtime Adapter
   - Agents can navigate and interact with preview via CDP
 - **Multi-Instance Recognition**
   - Some kind of local storage state so one Kleron app can open to a fresh state instead of maybe opening a project that is already open
 - Opening projects when another is already open doesn't fully reset state, causing data bleed into the newly opened project (eg default terminal location)
 - "Upload/Add File" from PC button in Chat prompt bar (pins just like a dragged file)
 - Persist Wiki scroll position
 - Persist workstream collapse states
 - **Chat Panel Upgrades**
   - Keyboard shortcuts for
     - Agent selection
     - Effort selection
     - FAFO mode
     - Fresh mode
 - **Chat Section Hiding/Agent Mode?**
   - Toggle that breaks layout out of centralized chat (Agent Mode?)
     - Hide entire chat zone
     - Chats just become panels like any other
 - **OpenAI and Cursor CLI Parsing Hardening**
   - Grok/Cursor doesn't wait for user response on ask_user, then proceeds to spam the tool flooding the char and blocking the conversation until all questions are answered
   - Extended tool call results are not scrolling the chat dropdown
   - ChatGPT and Cursor don't display the inline diff
