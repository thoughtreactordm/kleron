# Agent switch warning, multi-agent icon, and chat settings

**Branch:** `m3/p2-agent-warnings`
**Card:** https://www.notion.so/352735a359b281278036eaba78ee022b
**Phase:** P2: Multi-Chat & Sidebar

## Summary

Adds agent switch protection, multi-agent visual indicators, and chat-related settings to the upgraded chat system.

- **Agent switch warning** — When the user switches agents in a conversation that has an active Tier 2 (resume-capable) session, a `UModal` confirmation dialog warns that switching will break the resume chain. Gated by `chat.warnOnAgentSwitch` setting (default true). Confirm applies the switch; cancel aborts.
- **Multi-agent icon** — After each agent message is persisted, the store checks whether the conversation contains messages from 2+ distinct agent icons. If so, the conversation's sidebar icon updates to `i-lucide-layers` with a "Multiple agents" tooltip.
- **Chat settings** — `chat.maxConversations` (number, default 50, range 5–500) controls how many unpinned conversations are retained before automatic pruning on load. `chat.warnOnAgentSwitch` (boolean, default true) gates the warning dialog. Both wired into `SettingsChat.vue` with computed getter/setter and description.

## Files Changed

- `src/renderer/src/components/chat/AgentSwitchWarningDialog.vue` — New dialog component for agent switch confirmation (UModal with confirm/cancel)
- `src/renderer/src/components/chat/ChatSidebar.vue` — No direct changes needed; multi-agent icon flows through existing `agentIcon` binding
- `src/renderer/src/components/settings/SettingsChat.vue` — Wired `chat.maxConversations` and `chat.warnOnAgentSwitch` with computed getter/setter and range slider
- `src/renderer/src/stores/chat.ts` — Added `checkMultiAgentIcon()` for multi-agent detection after message persistence; auto-prune in `loadConversations` using `maxConversations` setting
- `src/renderer/src/views/Chat.vue` — Intercepts `onAgentChange` to show warning dialog when switching would break a resume session; imports and renders `AgentSwitchWarningDialog`
- `src/shared/settings/schema.ts` — Added `chat.maxConversations` and `chat.warnOnAgentSwitch` to schema interface, defaults, and metadata

## Test Plan

- [ ] Open a conversation with a Tier 2 agent (Claude, Codex, or Gemini), send a message, then switch to a different agent — warning dialog should appear
- [ ] Clicking "Cancel" on the warning dialog should abort the switch (agent stays the same)
- [ ] Clicking "Switch Agent" on the warning dialog should apply the new agent
- [ ] Disable `chat.warnOnAgentSwitch` in Settings, repeat the switch — no warning should appear
- [ ] Send messages from two different agents in the same conversation — sidebar icon should change to the layered "multiple agents" icon
- [ ] Open Settings > Chat — `Max Conversations` slider should appear with range 5–500, default 50
- [ ] Set max conversations to a low number, create more conversations than the limit, reload — oldest unpinned conversations should be pruned
- [ ] Both settings should persist across app restarts
