---
title: 'Spec: Codex App Server for interactive chat'
created: '2026-12-11T20:53:36.980Z'
updated: '2026-12-11T20:53:36.980Z'
---
# Spec: Codex App Server for interactive chat

**WS61 · Planned** · 2026-12-11 · Related to [[spec-chat-stream-resilience]] and [[spec-model-picker-upgrades]].

## Decision

A user selects Codex once. They can watch a reply arrive, approve an operation, redirect an active turn and return to the same conversation after restarting Kleron. Move interactive Codex chat to a persistent local App Server process. Keep exec for one-shot delegation and compatible unattended jobs. Interactive kanban and Familiar runs use the same session path when their policies and controls are supported. Keep the OpenAI brand, conversation history and model picker stable. No transport selector, hosted service, new account requirement or rewrite of HTTP providers.

Today each exec turn launches a process. The parser drops item IDs and treats even nonterminal error items as fatal. Chat closes the bubble on agent:error. A raw chunk probe can miss the resume ID, and a synthetic turn end can conceal a crash. Fix these independently while validating the new protocol. Further chat features belong on App Server.

## Ownership and routing

- Main owns the child process and protocol. Start with one lazy stdio child per live conversation to isolate cwd, credentials and permission scope. Reuse idle disposal and shut down on session close or app exit. No listening port. Revisit pooling only with measured need and proven isolation.
- Route through `src/main/services/AgentSessionService.ts` and `src/shared/adapters/codex.ts`. Select capabilities for the actual transport. Keep the existing preload boundary, `src/shared/streamEvents.ts`, renderer stores and chat components. Extend shared types only for missing semantics. Follow existing Nuxt UI, settings, tier and command conventions for any new controls.
- Use the installed CLI and its existing account. Validate against the [App Server protocol](https://developers.openai.com/codex/app-server/) and local schema. The audit baseline was codex-cli 0.177.1. Establish supported versions from evidence. Keep experimental methods optional.
- Preserve the current sandbox choice, Git protection, workspace and squad restrictions, tool gates and scoped MCP credentials. Reject unsupported approval requests safely. Never silently expand permissions or write secrets into logs, fixtures, process arguments or shared configuration.

## Turn contract

| Input | Kleron behavior |
|---|---|
| Start or resume thread | Persist the acknowledged thread ID against its conversation. Never bind by the focused tab. |
| Turn accepted | Bind the active turn and existing streaming bubble. Keep request IDs distinct from thread, turn and item IDs. |
| Text or reasoning summary | Append ordered deltas. Reconcile completion snapshots once. Keep summaries separate from answer text. |
| Tool or child activity | Pair by scoped item identity. Route child output separately and retain structured errors. |
| Approval or user question | Show one existing prompt to its owner and return one scoped decision. Cancel stale requests. |
| Warning or reroute | Keep the turn live and reflect the effective model. |
| Finish, failure or interrupt | Settle exactly once, clear pending state, persist the outcome and release queued work only when safe. |
| Connection lost after send | Mark the outcome uncertain, reconcile with thread history and offer explicit recovery. Never automatically resend a potentially executed prompt. |

## Delivery plan

### WS61-1 · Harden Codex exec turn completion, resume and tool pairing

Wave 1 · Can start immediately

In CodexParserService and PerTurnCliSession, preserve item IDs scoped to the turn. Pair interleaved results and multi-file operations without consuming another call’s result. Capture thread IDs from framed input. Classify warnings separately from failures and distinguish interrupts from crashes.

**Acceptance** — Replay a split thread.started, warnings followed by text, reversed A/B results, a failed turn followed by nonzero exit, and a crash before turn.started. Assert one terminal outcome, correct next resume and unchanged Cursor behavior.

### WS61-2 · Prove App Server compatibility and define the event contract

Wave 1 · Can start immediately

Probe the installed CLI in an isolated workspace. Record the tested version, stable schema subset, handshake, auth states, thread resume in both directions, approval scope, hooks, MCP injection and sandbox behavior. Map available methods to existing session and StreamEvent types. Document unsupported features and the UI states before implementation.

**Acceptance** — Commit sanitized fixtures and a capability matrix to the spec. Include old CLI, expired login and a thread created by exec. Treat unverified safety controls as cutover blockers.

### WS61-3 · Implement the local App Server session and policy boundary

Wave 2 · Requires WS61-2

Add a main-process adapter behind AgentSessionService with bounded stdio framing, request correlation, initialization, server-request handling and teardown. Reuse session lifecycle, workspace MCP credentials, hook policy, sandbox and Git safeguards. Keep production routing unchanged.

**Acceptance** — Use a fake child to exercise partial lines, out-of-order replies, unknown requests, timeout and process death. Demonstrate two isolated workspaces, denied operations, credential redaction and cleanup on close.

### WS61-4 · Bind conversations to threads and recover interrupted sessions

Wave 2 · Requires WS61-3

Reuse persisted session IDs, TurnJournal and existing conversation ownership. Start or resume the right thread with cwd, model, effort and mode context. Reconcile reload, missing threads, process loss and queued sends. Reject stale thread and turn events.

**Acceptance** — Test new and legacy chats, renderer reload during a turn, restart between turns, missing resume ID and two simultaneous conversations. Preserve transcript and avoid duplicate prompts or side effects.

### WS61-5 · Stream replies and support steer, stop and queue semantics

Wave 2 · Requires WS61-4

Map text and reasoning-summary deltas into shared chat ingestion. Reconcile final snapshots with previously rendered text. Route explicit steer to the expected active turn and stop to native interrupt. Preserve ordinary queue behavior and capability reporting for Familiar.

**Acceptance** — Replay delta plus snapshot, warning then success, duplicate completion, late deltas, concurrent stop and send, and rejected steer. Show a single answer and terminal state with no silently dropped input.

### WS61-6 · Normalize tools, changes, search and subagent activity

Wave 3 · Requires WS61-5

Map shell progress, MCP results and errors, search actions, file operations, diffs and child-agent activity onto existing cards and handoffs. Scope IDs to their owner, clip output and keep failed edits out of successful changes. Display only child details the protocol supplies.

**Acceptance** — Replay concurrent commands, a structured MCP failure, a multi-file add/update/delete with a failed edit, one search lifecycle and child completion. Verify pairing, counts, handoff and restored transcript.

### WS61-7 · Wire approvals, Plan mode and task progress into chat

Wave 3 · Requires WS61-5

Connect native requests to existing permission prompts and Kleron gates. Resolve allow, deny, cancel and expiry once. Keep Auto, interactive approval and Plan behavior truthful per capability. Reuse checklist and plan review flows, avoiding duplicate MCP asks.

**Acceptance** — Exercise deny, late approval after stop, pending prompt on reload, concurrent conversations, a plan revision and a transition to execution. Confirm denied actions never run and no plan is presented as enforced without a verified boundary.

### WS61-8 · Send pinned images through native Codex input

Wave 3 · Requires WS61-5

Extend the existing composer and queued-send path by capability. Use supported image inputs, preserve ordering and transcript previews, and retain file fallback only where appropriate. Handle temporary file lifetime, retry and unsupported models.

**Acceptance** — Check text-only, multiple images, queued sends, resumed chats, missing files and cleanup after cancellation. Verify Claude and HTTP attachment behavior remains intact.

### WS61-9 · Reconcile model choices, usage, account limits and compaction

Wave 3 · Requires WS61-5

Integrate discovered model and effort support with the existing picker and catalog. Reflect actual reroutes, login state, context, account limits and compaction in existing surfaces. Distinguish totals from deltas and cache or reasoning subsets from additive usage.

**Acceptance** — Compare two turns plus resume and compaction against captured counters. Verify no double counting, unavailable cost stays unknown, stale account data clears on sign-out and unsupported efforts cannot be sent.

### WS61-10 · Validate migration and switch interactive Codex routing

Wave 4 · Requires WS61-1, WS61-6, WS61-7, WS61-8, WS61-9

Run the release matrix below before changing defaults. Route eligible interactive sessions through App Server, retain exec for one-shot work and verified compatible fallback, and document rollback. Remove superseded chat-only paths after checking all callers.

**Acceptance** — Record CLI versions and results in the wiki. Verify legacy history, new chats, Familiar and kanban, MCP, permissions, rollback and cross-provider checks. Leave the default unchanged and record blockers if a required gate fails.

## Release matrix and rollback

Keep exec as the production default through Wave 3. Use a test-only entry point for end-to-end trials. Coordinate edits to shared adapter metadata, IPC, preload and chat ingestion across Wave 3 cards.

| Gate | Evidence required before switching |
|---|---|
| Continuity | Live fresh and exec-origin chats, reload, app restart and missing-thread recovery preserve history without replaying work. |
| Policy | Authorized and denied shell, file and MCP actions in a normal checkout and a squad worktree match the configured policy. Check pending approvals on disconnect. |
| Interaction | Exercise streamed text, tools, images, Plan, stop, steer, queued sends and usage in Electron. Verify interactive kanban and Familiar ownership. |
| Compatibility | Fixture tests for old or unavailable CLI, malformed traffic and crashes. Smoke-test Claude, Cursor, ACP, HTTP and one-shot Codex. Run lint, typecheck and full tests on the integrated branch. |
| Rollback | Revert routing and demonstrate safe resume for compatible IDs. Preserve incompatible threads and offer recovery with a clear explanation. |

Allow automatic exec fallback only before submission when compatibility and equivalent policy are established. Authentication, policy denial and ambiguous execution require a visible remedy. Never retry a blocked operation through a different transport. Record any unavailable live checks as outstanding before enabling the default.
