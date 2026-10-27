---
taskId: 01M5X24Q6DPEQ568AZHRETEGRS
title: 'Continue in chat: fork or seed a chat from a Familiar run'
status: in-review
priority: medium
labels:
  - familiar
  - chat
workstream: WS31
workstreamId: WS31-23
effort: high
order: 32
created: '2026-10-26T21:33:54.763Z'
updated: '2026-10-26T23:01:33.641Z'
---
**Goal:** Take over a Familiar run yourself, in a normal chat, without losing its context. Spec: [[spec-familiar]] §5.10, §13 Q6. This card has no P2 dependencies and can start right away.

### Scope
- **Entry points:** "Continue in chat" on a run's detail in the Runs tab, and on stopped-run inbox items. It's offered only when the run isn't `running` or `queued`.
- **Fork where the brand can (Q6).** Enumerate all five launch brands, and verify each CLI's real flags before building (brand flags aren't interchangeable; see AGENTS.md):
  - Claude: `--resume <id> --fork-session`.
  - Codex: check whether `codex` can fork a session (a `fork` subcommand, or a fork option on `exec resume`).
  - Cursor: check `agent --resume` for a fork option.
  - Kiro: check whether the pinned `@agentclientprotocol/sdk` exposes `session/fork`.
  - HTTP brands: there's no session id, so they always seed.

  Record the capability as a brand capability flag (`src/shared/capabilities.ts`), not as a Familiar-only table. A fork must never continue the Familiar session itself. Make sure `recovery.sessionId` (or a run column) is stored for every run, not only interrupted ones.
- **Seed elsewhere:** a new chat with the run's summary, the diff stat plus a bounded diff, the recovery record and the card attached as context. Don't send a half-written user turn, because the model may act on it ([[opus-55-continues-unfinished-user-turn]]). You write the first message.
- **Binding:** either way, the chat binds to the same card, with its cwd on the Familiar worktree branch. It uses normal chat tools and permissions, not Familiar's tool profile or PolicyGate handler.
- **Shared worktree:** while that chat is bound, the RunEngine treats the project's writer lease as held. The queued `stopReason` is "a chat holds the Familiar worktree". The card is chat-held, so Familiar can't re-run it until you unbind.
- **Pending approvals:** continuing a `waiting-approval` run first confirms, then expires its pending approvals, so an approval can't resume Familiar behind your chat. The seed lists what was pending.

### Verify
- Claude: continuing a done run forks it, and the original session is untouched.
- HTTP brand: the chat is seeded, and the first turn is yours.
- While the chat is bound, a new run on that project queues with the chat stopReason, and starts once you unbind.
- `npm run lint && npm run typecheck`. GUI check in your dev instance.

### Lifecycle / sign-off
PR into the P2 release's integration branch. Push, then In Review.
