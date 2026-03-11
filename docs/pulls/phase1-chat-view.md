# feat: Chat view with message thread, prompt input, agent selector

**Branch:** `phase1/chat-view` → `main`

## Summary

- **Chat UI**: Full-height message thread (UChatMessages/UChatMessage), sticky UChatPrompt, empty state
- **Role-based rendering**: User (right-aligned bubble), agent (left-aligned with agentLabel badge), system (centered muted)
- **Agent selector**: USelect dropdown in prompt footer — Claude Code, Composer 1.5 (Phase 1 hardcoded)
- **useAgentConfig**: Composable with default Claude Code; persists selection to useChatStore
- **Submit flow**: Enter or button; auto-scroll to bottom on new message

## What This Unlocks

WS-5 Chat View foundation. Users can type messages, choose an agent, and see the conversation thread. Kick-off integration (spawn terminal, system messages) follows in WS-6.

## Notes

- No API calls — CLI wrapper only per orchestration plan
- AgentConfig includes flagFormat for spec path handoff (WS-6)

## Test Plan

- [ ] `npm run dev` launches without errors
- [ ] Chat view loads with empty state
- [ ] Type and submit message → appears right-aligned
- [ ] Agent selector shows Claude Code, Composer 1.5; defaults to Claude Code
- [ ] Selection persists when switching agents
- [ ] New message scrolls to bottom

## Changes

| File | Change |
| ---- | ------ |
| `src/renderer/src/composables/useAgentConfig.ts` | New composable: Phase 1 agents (Claude Code, Composer 1.5) |
| `src/renderer/src/views/Chat.vue` | UChatMessages, UChatMessage, UChatPrompt, USelect, empty state |
| `src/renderer/src/stores/chat.ts` | Default selectedAgent to Claude Code |
