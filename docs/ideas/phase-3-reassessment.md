# Phase 3 Reassessment — Leaner Orchestration via Claude Native Features

> Analysis date: 2026-03-22
> Context: Phase 3 Orchestration Plan review against current Claude ecosystem (Agent SDK, Agent Teams, Channels)

## Phase 3 Progress Snapshot

### Built (Layer 0 + Infra foundations)

| Component                               | Status   | Location                                                         |
| --------------------------------------- | -------- | ---------------------------------------------------------------- |
| **StreamParserService**                 | Complete | `src/main/services/StreamParserService.ts`                       |
| **Timeline Panel**                      | Complete | `src/renderer/src/components/timeline/TimelinePanel.vue` + store |
| **Real-time event streaming**           | Complete | `src/renderer/src/utils/stdoutParser.ts`                         |
| **Per-agent cost + handoff extraction** | Complete | Integrated into StreamParser + timeline store                    |
| **WorktreeService**                     | Complete | `src/main/git/WorktreeService.ts` + IPC handlers                 |
| **Worktree-aware kickoff**              | Complete | `src/renderer/src/composables/useKickoff.ts`                     |

### Not Started (Upper layers)

| Workstream                            | Status | What                                                                                          |
| ------------------------------------- | ------ | --------------------------------------------------------------------------------------------- |
| **WS-C**: Orchestration Protocol      | 0%     | `.allurbase/orchestration/` dir, `plan.json`, task schemas, file watcher, orchestration store |
| **WS-D**: Agent Registry (remaining)  | ~30%   | Agent registry schema, MCP config injection, concurrency limiter                              |
| **WS-E**: App MCP Server              | 0%     | `McpServerService`, tools, resources, transport                                               |
| **WS-F**: SDK Orchestrator & Chat     | 0%     | Claude SDK in main process, chat dispatch, model tiering, context compaction                  |
| **WS-G**: Cost Guardrails (remaining) | ~40%   | `CostTrackingService`, budget caps, dashboard, kill-all                                       |

### Kanban Staleness

Several cards are out of sync with reality:

- WorktreeService and worktree-aware kickoff are marked "Backlog" but fully implemented
- WS-A cards are stuck "In Review" but are complete in code

---

## Why the Original Plan is Overengineered

The Phase 3 plan was written before Claude's multi-agent primitives matured. It assumes AllUrBase needs to **be** the orchestrator. The newer tools suggest AllUrBase should **observe and present** orchestration that Claude handles natively.

### What still makes sense

- Layer 0 foundation (stream parser, timeline, worktrees) is genuinely useful and already built
- Git worktree isolation per agent is a solid pattern
- Real-time timeline visibility into agent activity is the core value prop

### What's problematic

- **WS-C (Filesystem orchestration protocol)**: Custom job scheduler via JSON files + file watchers. Duplicates what Claude Code and Agent SDK handle natively.
- **WS-E (App MCP Server)**: In-process MCP server so agents can "call back into the app." Channels solves this — agents can push events to the app without a custom MCP server.
- **WS-F (SDK Orchestrator)**: Running the Anthropic SDK in Electron's main process as a "brain" that dispatches CLI agents is the heaviest lift and most fragile — maintaining a custom orchestration loop, context compaction, model tiering, and failure recovery.

---

## Recommended Leaner Architecture

### Core insight

Instead of AllUrBase orchestrating agents (telling them what to do, managing state, handling handoffs), let **Claude Code's native multi-agent capabilities** do the orchestrating, and make AllUrBase the **best possible window into what's happening**.

### Keep as-is (already built)

- **StreamParserService** — eyes into agent activity
- **Timeline panel** — the visualization layer
- **WorktreeService + worktree-aware kickoff** — isolation

### Replace WS-C/D/E/F with:

#### A) Agent Teams integration (replaces WS-C, WS-D, WS-F)

Claude Code Agent Teams (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`) already handles:

- A team lead that decomposes work and dispatches specialists
- Peer-to-peer messaging between agents
- Shared task lists with claim-based coordination
- Independent context windows per agent

AllUrBase's job: spawn a Claude Code session with Agent Teams enabled, parse the stream-json output (already done), and **visualize the team coordination in the Timeline**. No custom orchestration protocol needed.

**References:**

- [Claude Code Agent Teams Guide](https://claudefa.st/blog/guide/agents/agent-teams)
- [Building agents with the Claude Agent SDK](https://www.anthropic.com/engineering/building-agents-with-the-claude-agent-sdk)

#### B) Channels integration (replaces WS-E)

Claude Channels push real-time events into Claude Code sessions from external sources. Instead of building an MCP server for agents to call back into the app:

- Use a custom Channel to push app context (file changes, user approvals) into the agent's session
- Agents communicate back via their normal stream-json output, which the parser already handles

**References:**

- [Anthropic turns Claude Code into an always-on AI agent with Channels](https://the-decoder.com/anthropic-turns-claude-code-into-an-always-on-ai-agent-with-new-channels-feature/)
- [Claude Channels Tutorial](https://byteiota.com/claude-channels-tutorial-real-time-ai-events-2026/)

#### C) Agent SDK for programmatic orchestration (simplified WS-F)

If more control is needed than Agent Teams provides, the Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) lets you build a custom orchestrator with subagents — handling context management, tool routing, and completion natively. ~200 lines of orchestration logic instead of thousands.

**References:**

- [Agent SDK overview](https://platform.claude.com/docs/en/agent-sdk/overview)
- [Subagents in the SDK](https://platform.claude.com/docs/en/agent-sdk/subagents)
- [Agent SDK streaming output](https://platform.claude.com/docs/en/agent-sdk/streaming-output)

#### D) Timeline as the differentiator

The **novel value** of AllUrBase is not orchestration — it's **visualization and human-in-the-loop review**. Double down on:

- Rich timeline rendering: agent dependency graph, task status, cost burn rate as a visual dashboard
- Review gates: when an agent completes, surface the worktree diff with one-click merge/reject
- Cost dashboard: aggregate costs from stream-json across all agents (simplified WS-G)
- "Kill All" escape hatch: straightforward since we control the PTY processes

### Comparison

| Original Plan                                     | Leaner Alternative                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------- |
| Build custom orchestration protocol (WS-C)        | Let Agent Teams / Agent SDK handle coordination                     |
| Build agent registry + concurrency limiter (WS-D) | Agent Teams manages its own pool; just cap PTY spawns               |
| Build App MCP Server (WS-E)                       | Use Channels for bidirectional app-agent communication              |
| Build SDK Orchestrator in main process (WS-F)     | Either Agent Teams (zero code) or Agent SDK (minimal code)          |
| 7 workstreams, ~25 kanban cards                   | ~3 workstreams: Timeline polish, Agent Teams integration, Review UX |

---

## Open Questions

1. **Agent Teams maturity**: It's still experimental (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`). How stable is it for production use in a desktop app?
2. **Channels availability**: Research preview, requires Claude.ai auth (not API key). Does this work for our use case where the app spawns agents?
3. **Stream-json event coverage for Teams**: Does Agent Teams emit enough structured stream-json events (team lead dispatching, teammate claiming tasks, peer messages) for the Timeline to render a useful picture? Or would we only see the top-level agent's output?
4. **Worktree integration**: Agent Teams may have its own `--worktree` flag (`claude -w`). Does this conflict with or complement our WorktreeService?
5. **Cost tracking across teammates**: Does the `result` event aggregate costs from all teammates, or only the team lead? Critical for budget enforcement.

## Stream Parser Hardening (completed alongside this analysis)

During this review, several bugs were identified and fixed in the StreamParserService:

1. **`--verbose` flag was missing from headless flags** — CLI refused to run in stream-json mode without it (root cause of "not reporting")
2. **Parser state not reset between JSON objects** — malformed JSON permanently corrupted the parser
3. **Unbounded jsonBuffer growth** — unmatched `{` caused memory leak; added 512KB cap
4. **`tool_result.content` assumed string** — now handles array content blocks from Claude API
5. **Unknown event types silently dropped** — now logs `console.warn` for new/unrecognized types
6. **ANSI strip regex gaps** — expanded to cover DEC private modes, cursor save/restore, terminal reset
7. **Worktree creation on fresh repos** — `git revparse HEAD` fails with no commits; now creates initial commit
8. **Error toast swallowed real message** — IPC-serialized errors weren't `instanceof Error`; now extracts message defensively
9. **Stale worktree refs** — auto-prunes before creating to handle leftover state from crashed sessions
