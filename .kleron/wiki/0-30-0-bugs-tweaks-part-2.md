---
title: 0.30.0 Bugs/Tweaks Part 2
created: '2026-12-21T04:08:03.249Z'
updated: '2026-12-21T04:08:03.249Z'
---
# 0.30.0 Bugs/Tweaks Part 2

 - Mac: Kleron logo not adjusting properly when Space Strip is opened/closed
 - Submitting a pinned card should assign it to that chat/Familiar (if not already, is bugged?)
 - Faux formatting in chat composer; typing Markdown will format minor things, bullets for lists, bolded/italic text, etc
 - Model Selector bug: in Favorites/Recent hovering models swaps their effort sections on/off making it impossible to simply move the mouse down from a selection to select its effort (if applicable); the mouse has to avoid them completely to select effort; effort should therefore be activated when a model is selected
 - Preview mode needs a "No cache" option
 - Claude's usage tracker only showing the 7d Fable % and nothing else
 - **Hot Settings:** Panels with unique settings receive a "hot settings" popout that provides a quick access to those settings
 - Cards that fail checks are not reporting back -> do we need MCP Events? Awaits?
   - How can we prevent agents from running checks themselves vs sending the card to review to run it there and wait for the results?
 - Panel/resize sashes should be ubiqitous across the app per Flush or Spaced layouts
 - Gemini models (maybe ACP?) - Answers to ask_questions get queued up even though the chat has ended/waiting for answers
 - Kanban scope deck scrolling resets to top intermittently
 - Project navigato in top bar needs a smoother transition (jank from large project names to small and vis a versa)
   - Better transition from space to space in general? Fade/blur in out?