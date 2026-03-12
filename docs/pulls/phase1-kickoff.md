# feat(P1): useKickoff composable + Spec toolbar agent dropdown

## Summary

- Extracted `AgentConfig` type into `src/renderer/src/types/agent.ts` and centralised the agent list in `useAgentConfig` as `PHASE1_AGENTS`; removed the duplicated inline default from the chat store
- Added `promptMode` field to `AgentConfig` (`'inline-prompt'` | `'file-flag'`) to control how the spec is passed to a CLI agent; inline mode reads the file via shell substitution to avoid PTY newline-splitting issues
- Implemented `useKickoff` composable covering both `spec` and `chat` sources: saves dirty docs, validates project + spec state, opens a terminal tab, and dispatches the shell command; adds a chat message when called from the Chat view
- Wired the **Kick Off** button in `SpecToolbar` to a `UDropdownMenu` listing all configured agents; each item calls `kickoff({ agent, source: 'spec', specDoc })`
- Simplified `Chat.vue` by delegating all kickoff logic to `useKickoff`, removing ~30 lines of duplicated shell-escaping and terminal-dispatch code

## Test plan

- [ ] Open a project folder, open a spec doc, click **Kick Off → Claude Code** — terminal tab should open and `claude <spec-contents>` should fire
- [ ] Click **Kick Off** with a dirty spec — doc should auto-save before the command runs
- [ ] Click **Kick Off** with no project open — warning toast should appear, no terminal tab opened
- [ ] Send a message from Chat view — terminal tab should open, agent response message should appear in the thread
- [ ] Send from Chat with no project — warning toast (no terminal tab)
