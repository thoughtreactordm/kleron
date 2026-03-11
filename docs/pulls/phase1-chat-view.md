# feat: Chat view with message thread, prompt input, agent selector and kick-off

**Branch:** `phase1/chat-view` → `main`

## Summary

- **Chat UI**: Full-height message thread (UChatMessages/UChatMessage), sticky UChatPrompt, empty state
- **Role-based rendering**: User (right-aligned bubble), agent (left-aligned with agentLabel badge), system (centered muted)
- **Agent selector**: USelect dropdown in prompt footer — Claude Code, Composer 1.5 (Phase 1 hardcoded)
- **useAgentConfig**: Composable with default Claude Code; persists selection to useChatStore
- **Submit flow**: Enter or button; auto-scroll to bottom on new message
- **Kick-off integration**: On submit with a project open, spawns agent terminal, injects prompt via `terminalInput`, adds placeholder agent message, opens terminal panel

## What This Unlocks

WS-5 Chat View foundation. Users can type messages, choose an agent, see the conversation thread, and kick off the selected CLI agent. Agent output appears in the terminal; chat shows a placeholder until future streaming/parse integration.

## Notes

- No API calls — CLI wrapper only per orchestration plan
- AgentConfig includes flagFormat for spec path handoff (future)
- Composer uses `agent` CLI (not `cursor` — that opens the IDE)
- UChatMessage requires `parts` prop; we pass `[]` when using `content` or slot
- Requires project folder open; system message prompts if none

## Test Plan

- [ ] `npm run dev` launches without errors
- [ ] Chat view loads with empty state
- [ ] Type and submit message → appears right-aligned
- [ ] Agent selector shows Claude Code, Composer 1.5; defaults to Claude Code
- [ ] Selection persists when switching agents
- [ ] New message scrolls to bottom
- [ ] Submit without project open → system message "Open a project folder first to run agents"
- [ ] Submit with project open → terminal panel opens, agent tab spawns, prompt injected, placeholder agent message appears

## Changes

| File                                             | Change                                                                   |
| ------------------------------------------------ | ------------------------------------------------------------------------ |
| `src/renderer/src/composables/useAgentConfig.ts` | New composable: Phase 1 agents (claude, agent) with correct CLI commands |
| `src/renderer/src/views/Chat.vue`                | UChatMessages, UChatMessage (parts=[]), UChatPrompt, USelect, kick-off   |
| `src/renderer/src/stores/chat.ts`                | Default selectedAgent to Claude Code                                     |
