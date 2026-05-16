# C2: Autostart session lifetime & idle-timeout integration

**Branch:** `mx/c2-autostart-idle`
**Card:** https://www.notion.so/361735a359b2816f9a17fc4504b15805
**Phase:** C: Autostart

## Summary

Wires idle-timeout into a distinct UI state so timed-out sessions are visually differentiated from normally closed ones in both the sidebar and the active chat view.

- **Distinct `'timed-out'` session status** — `getSessionStatus()` in the chat store now returns `'timed-out'` for sessions whose end reason was `'idle-timeout'` (previously collapsed into `'closed'`), enabling downstream UI to distinguish timeout from normal close.
- **Amber clock icon in sidebar** — ChatSidebar shows a `i-lucide-clock` icon in amber when the session for a conversation has timed out, distinct from the muted minus for a normally closed session.
- **Timeout banner in chat** — Chat.vue adds a `currentSessionStatus` computed and renders a contextual amber banner above the prompt when the active conversation's session has timed out, informing the user before they type a follow-up.

## Files Changed

- `src/renderer/src/stores/chat.ts` — `getSessionStatus()` now maps `'idle-timeout'` end reason to `'timed-out'` status instead of `'closed'`
- `src/renderer/src/components/chat/ChatSidebar.vue` — Added amber clock icon case for `'timed-out'` session status
- `src/renderer/src/views/Chat.vue` — Added `currentSessionStatus` computed and timeout banner rendered above the input area

## Test Plan

- [ ] Start a Claude stream session and let it idle past the configured timeout — session ends and sidebar shows amber clock icon
- [ ] The same timeout behavior applies to sessions started via spec autostart (not only chat-initiated sessions)
- [ ] After idle timeout, the active chat view shows the amber "Session timed out" banner above the input
- [ ] After a normal (non-timeout) session close, sidebar shows the muted minus icon (not the clock)
- [ ] After an error, sidebar shows the red circle-x icon (not the clock)
- [ ] Starting a new session for a timed-out conversation clears the timed-out state and returns to normal streaming/idle icons
