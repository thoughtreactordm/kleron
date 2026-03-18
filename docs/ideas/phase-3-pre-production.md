# Phase 3 Pre-Production: Inter-Agent Communication & Automation

## Current State

AllUrBase today launches agents (Claude Code, Cursor Composer) as **isolated one-shot PTY processes**. Each agent:

- Receives its prompt via stdin pipe or inline CLI flag
- Runs in its own terminal tab with no awareness of other agents
- Communicates back to the app only through terminal output capture and git diffs
- Has no mechanism to signal, delegate to, or receive instructions from another agent

The review bridge is the closest thing to a "handoff" — when an agent exits, the app diffs git changes and opens review tabs. But this is a post-mortem inspection, not a live coordination protocol.

**The gap:** There is no orchestration layer, no shared message bus, and no structured data exchange between agents. To automate entire workstreams, we need all three.

---

## The Vision (from the Orchestration Doc)

The Notion doc lays out a specific end-state workflow that should anchor all architectural decisions:

> 1. User writes a spec in the Markdown editor and kicks off via Kickoff Configurator or chat
> 2. Claude CLI spawns in a background terminal — **sends a message to AllUrBase that it has started**
> 3. Claude's initial kickoff creates 2-3 spec docs for other agents (e.g., Composer 1.5 instances)
> 4. **AllUrBase spins up terminals for each dispatched agent** — tabs appear, views stay hidden, each agent **messages AllUrBase on start**
> 5. Composer agents complete, run sign-off skills, and **send a hand-off message via WebSocket/messaging to AllUrBase**
> 6. AllUrBase receives completion + hand-off message and **relays it back to the originator** (Claude Code)
> 7. Originator validates results against spec and hand-off docs, then signals completion or escalates

Key requirements embedded in this vision:

- **Bidirectional messaging**: Agents must be able to send structured messages TO the app (not just emit terminal output)
- **Relay/routing**: The app must be able to forward messages BETWEEN agents (originator ↔ specialists)
- **Lifecycle signals**: Start, progress, completion, error, and hand-off are all distinct message types
- **Background execution**: Agent terminals are hidden by default — the Timeline and messaging layer are the primary visibility surface
- **Originator pattern**: The kickoff agent remains alive and orchestrates; it's not fire-and-forget

### The Chat Agent as Senior Architect

The Notion doc also envisions the Chat experience as more than a chatbot — it should function as a **senior software architect harness** with deep domain knowledge on LLM agents and how to delegate to them. This means:

- The chat agent understands which agents are best suited for which tasks
- It can decompose a user's high-level request into agent-appropriate work units
- It knows the project's architecture, conventions, and current state
- It decides the best harness(es) for the job when given a spec

This is the **brain** of the orchestration system — whether it's implemented as a Claude Code instance with custom tools, an SDK-powered service, or a hybrid of both.

### Custom Integrations Layer (Token Reduction via In-App SDKs)

One of the most impactful ideas from the doc is embedding **provider SDKs directly in the app** to short-circuit the MCP/tool-call overhead that agents currently pay:

> Instead of an agent using MCP tool calls to interact with Supabase, GitHub, Notion, or Jira (each call costing input+output tokens for tool definition, reasoning, and result parsing), AllUrBase can expose these as **native app services** that the orchestrator or user can invoke directly through the UI.

Concrete examples:

- **GitHub**: PR creation, issue management, status checks — the app calls `@octokit/rest` directly instead of agents running `gh` CLI commands or MCP tools
- **Notion**: Task status updates, doc fetching — the app already has the Notion MCP; embedding the SDK means the orchestrator can update cards without burning agent tokens
- **Supabase**: Database queries, auth management — in-app SDK means agents describe what they need and the app executes it
- **Jira**: Sprint management, ticket updates — same pattern

The architecture for this:

```
┌────────────────────────────────────────────┐
│              IntegrationsService            │
│                                             │
│  ┌──────────┐ ┌────────┐ ┌──────────────┐ │
│  │ GitHub   │ │ Notion │ │  Supabase    │ │
│  │ (octokit)│ │ (SDK)  │ │  (client)    │ │
│  └────┬─────┘ └───┬────┘ └──────┬───────┘ │
│       └───────────┼─────────────┘          │
│                   │                         │
│          IPC / MCP tools                    │
│                   │                         │
│    ┌──────────────┴──────────────┐         │
│    │  Renderer UI    │  Agents   │         │
│    │  (manual use)   │  (via MCP)│         │
│    └─────────────────────────────┘         │
└────────────────────────────────────────────┘
```

This creates a **dual-access pattern**: humans use integrations through the UI, agents use them through MCP tools that call the same underlying SDK — but neither pays the token cost of the agent discovering and reasoning about the integration from scratch.

---

## Design Space: What Are We Actually Building?

The end goal has several dimensions:

1. **Agent-to-Agent Communication** — Agent A can delegate subtasks to Agent B, receive results, and continue
2. **Orchestration** — A coordinator (human, AI, or hybrid) can define multi-step workflows and dispatch them
3. **Shared Context** — Agents share a common understanding of project state, task progress, and constraints
4. **UI Integration** — The app surfaces all of this in a coherent, reviewable timeline
5. **Token Efficiency** — Minimize redundant context loading and tool calls across agents

---

## Approach 1: Message Bus (WebSocket/IPC Event System)

### Concept

Add a central message broker in the main process. Agents, the renderer, and any future services all communicate through typed events on a shared bus.

### Architecture

```
┌─────────────────────────────────────────────────┐
│                  Main Process                    │
│                                                  │
│  ┌──────────────────────────────────────────┐   │
│  │           MessageBroker Service           │   │
│  │  (EventEmitter + topic routing + log)     │   │
│  └──────┬──────────┬──────────┬─────────────┘   │
│         │          │          │                   │
│    ┌────┴───┐ ┌────┴───┐ ┌───┴────┐             │
│    │ PTY #1 │ │ PTY #2 │ │ PTY #3 │             │
│    │(Claude)│ │(Cursor)│ │(shell) │             │
│    └────────┘ └────────┘ └────────┘             │
│         │          │          │                   │
│         └──────────┼──────────┘                   │
│                    │ IPC                          │
│  ┌─────────────────┴────────────────────────┐   │
│  │              Renderer (Vue)               │   │
│  │  Timeline · Orchestrator UI · Stores      │   │
│  └───────────────────────────────────────────┘   │
└─────────────────────────────────────────────────┘
```

### How It Works

- **MessageBroker** lives in main process, maintains a topic-based pub/sub system
- Each agent PTY gets a **parser adapter** that extracts structured events from its output stream (e.g., Claude's `stream-json` format already emits structured tool-use events)
- The broker routes messages: `agent:claude → topic:task-complete → agent:cursor`
- Renderer subscribes to all topics for timeline display
- Messages are typed and logged for replay/debugging

### Message Types (draft)

```
task:assign        { from, to, spec, context, constraints }
task:progress      { from, percent, summary }
task:complete      { from, result, artifacts[] }
task:failed        { from, error, canRetry }
context:share      { from, key, value }       // shared scratchpad
review:request     { from, files[], baselineSha }
review:decision    { from, approved, comments }
orchestrator:plan  { steps[], dependencies }
orchestrator:next  { stepId, assignee }
```

### Pros

- Decoupled — agents don't need to know about each other directly
- Extensible — new agent types plug in by implementing a parser adapter
- Observable — every message flows through one point for logging/UI
- Works with current PTY architecture (agents still run as CLI processes)

### Cons

- Agents can't natively subscribe to a message bus — they're CLI processes, not services
- Requires output parsing to extract structured data from each agent's stream
- Two-way communication requires injecting messages into PTY stdin, which is fragile

### Key Insight

This approach works well for **app-mediated orchestration** (the app decides what to do next based on agent output), but poorly for **agent-initiated delegation** (an agent spontaneously asking another agent for help).

---

## Approach 2: Orchestrator Agent Pattern

### Concept

Instead of peer-to-peer agent communication, introduce a **single orchestrator agent** that decomposes work and dispatches to specialist agents. The orchestrator is the only entity that needs to understand the full workflow — specialists just execute their slice.

### Architecture

```
Human defines workstream
        │
        ▼
┌─────────────────────┐
│  Orchestrator Agent  │  ← runs as a persistent/long-lived process
│  (Claude Code)       │
│                      │
│  Has access to:      │
│  - Project context   │
│  - Task queue        │
│  - Agent registry    │
│  - Git state         │
│  - Review status     │
└──────┬──────┬───────┘
       │      │
  ┌────┴──┐ ┌─┴─────┐
  │Claude │ │Cursor  │  ← specialist agents (ephemeral)
  │(impl) │ │(impl)  │
  └───────┘ └────────┘
```

### How It Works

1. User defines a workstream (e.g., "implement these 5 Notion cards")
2. Orchestrator agent reads the cards, creates a dependency graph, and plans execution order
3. For each task, the orchestrator:
  - Writes a focused spec/prompt to a temp file
  - Spawns a specialist agent via the app's terminal system
  - Monitors output for completion/failure
  - Reviews results (git diff) before proceeding
  - Decides whether to proceed, retry, or escalate to human
4. The app provides the orchestrator with tools (via MCP or CLI flags) to:
  - Spawn agents
  - Check git status
  - Read review feedback
  - Update task status
  - Signal the UI

### Two Sub-Variants

**A) Orchestrator as an internal app service (TypeScript)**

- Lives in main process or as a spawned Node worker
- Uses LLM API calls (not CLI) for decision-making
- Has direct access to all app services (git, fs, settings)
- Most token-efficient: can make targeted API calls with minimal context

**B) Orchestrator as a Claude Code instance with custom tools**

- Runs as a Claude Code process with MCP servers providing app integration
- The app exposes an MCP server that gives the orchestrator access to: spawn agents, read git state, update UI, manage tasks
- Leverages Claude Code's existing tool-use infrastructure
- Less efficient (full CLI overhead) but faster to build

### Pros

- Clear separation of concerns — orchestrator thinks, specialists execute
- Human review can gate each step (orchestrator pauses for approval)
- Matches the existing Spec → Code → Review flow naturally
- Orchestrator can maintain long-term context about the workstream

### Cons

- Single point of failure — if orchestrator hallucinates a bad plan, everything downstream is affected
- Orchestrator needs significant context about the project to make good decisions
- Specialist agents can't easily "call back" to the orchestrator mid-task

---

## Approach 3: Claude Code Sub-Agents (Native SDK)

### Concept

Claude Code already has a **sub-agent spawning capability** (`Agent` tool) where a parent agent can launch child agents that run autonomously and return results. AllUrBase could leverage this directly.

### How It Works

- The orchestrator runs as a Claude Code instance
- It uses Claude Code's built-in `Agent` tool to spawn sub-agents for:
  - File exploration and research
  - Focused implementation tasks
  - Test execution and validation
  - Code review
- Sub-agents inherit the project context and tool access
- Results flow back to the parent agent automatically

### What AllUrBase Adds

- **Visibility**: Parse the `stream-json` output to surface sub-agent activity in the Timeline
- **Control**: Intercept agent spawning to enforce policies (max concurrent agents, review gates)
- **Context injection**: Pre-load sub-agents with relevant project context from the app's stores
- **Review integration**: When a sub-agent completes, automatically trigger the review bridge

### Pros

- Zero custom protocol needed — uses Claude Code's native architecture
- Sub-agents already handle context management, tool use, and error recovery
- The parent-child relationship is built in
- Token-efficient: Claude Code's sub-agents are designed to minimize context

### Cons

- Locked to Claude Code — can't orchestrate Cursor or other non-Claude agents this way
- Limited control over sub-agent behavior from the app
- Opaque: sub-agent internals aren't easily surfaced in the UI without output parsing
- Claude Code's sub-agent protocol may change between versions

---

## Approach 4: MCP Server as Integration Layer

### Concept

The app exposes an **MCP (Model Context Protocol) server** that any agent can connect to. This gives agents structured access to app state and services without going through terminal I/O.

### Architecture

```
┌──────────────────────────────────────────────┐
│                AllUrBase App                  │
│                                               │
│  ┌────────────────────────────────────────┐  │
│  │        MCP Server (main process)       │  │
│  │                                         │  │
│  │  Resources:                             │  │
│  │   - project://state                     │  │
│  │   - project://files/{path}              │  │
│  │   - project://git/status                │  │
│  │   - project://timeline                  │  │
│  │   - project://tasks                     │  │
│  │                                         │  │
│  │  Tools:                                 │  │
│  │   - spawn_agent(config, prompt)         │  │
│  │   - update_task(id, status)             │  │
│  │   - request_review(files[])             │  │
│  │   - notify_user(message, severity)      │  │
│  │   - read_review_feedback(reviewId)      │  │
│  │   - share_context(key, value)           │  │
│  │   - delegate_to(agentId, subtask)       │  │
│  └────────────────────────────────────────┘  │
│                    ▲                          │
│          ┌────────┼────────┐                 │
│          │        │        │                 │
│     ┌────┴───┐ ┌──┴────┐ ┌┴───────┐        │
│     │Claude  │ │Claude │ │Cursor  │        │
│     │(orch.) │ │(impl) │ │(impl)  │        │
│     └────────┘ └───────┘ └────────┘        │
└──────────────────────────────────────────────┘
```

### How It Works

- AllUrBase runs a local MCP server (stdio or SSE transport)
- When spawning an agent, the app configures it to connect to this MCP server
  - Claude Code: `--mcp-config` flag or project `.mcp.json`
  - Other agents: equivalent configuration
- Agents can now:
  - **Read** project state as MCP resources (file tree, git status, task list)
  - **Call** app tools (spawn another agent, update status, request review)
  - **Receive** notifications when state changes (via MCP notifications/sampling)

### The Key Unlock: Agent-Initiated Delegation

With MCP tools, an agent can call `delegate_to("cursor", "implement the CSS for component X")` and the app handles:

1. Spawning the target agent
2. Passing the subtask prompt
3. Monitoring completion
4. Returning the result to the calling agent

This gives us **true agent-to-agent communication** mediated by the app, without agents needing to know about each other's internals.

### Pros

- **Standard protocol** — MCP is supported by Claude Code, and adoption is growing across AI tools
- **Structured data** — no output parsing needed; agents call typed tools and read typed resources
- **Bidirectional** — agents can both read from and write to the app
- **Agent-agnostic** — any MCP-compatible agent can participate
- **Token-efficient** — agents read only the resources they need, not the entire project state
- **Built-in context sharing** — MCP resources are the shared scratchpad

### Cons

- MCP server implementation is non-trivial (but well-documented)
- Not all agents support MCP yet (Cursor's support is newer/limited)
- MCP transport needs to be configured per agent spawn
- Adds a dependency on the MCP protocol's stability

### This is likely the strongest foundation for the long term.

---

## Approach 5: Shared Filesystem Protocol (Low-Tech, High-Leverage)

### Concept

Use the filesystem as the communication channel. Agents already read and write files — formalize this into a protocol.

### How It Works

```
.allurbase/
  orchestration/
    plan.json              ← current workstream plan
    tasks/
      001-implement-auth.md    ← task spec
      001-implement-auth.status ← "pending" | "in-progress" | "complete" | "failed"
      001-implement-auth.result.md ← agent writes findings/notes here
    context/
      shared-decisions.md  ← accumulated architectural decisions
      agent-notes.md       ← agents append notes for subsequent agents
    handoff/
      from-claude-to-cursor.md ← explicit handoff instructions
```

- The orchestrator (app or agent) writes task specs and a plan
- Agents read their assigned task, write results, update status files
- Subsequent agents read prior agents' notes for context
- The app watches `.allurbase/orchestration/` for changes and updates the UI

### Pros

- **Dead simple** — no new protocols, no servers, just files
- **Works with any agent** — every agent can read and write files
- **Inspectable** — humans can read the orchestration directory at any time
- **Git-friendly** — the orchestration state is version-controlled
- **Resilient** — if the app crashes, the state persists on disk

### Cons

- No real-time signaling (requires polling or fs watchers)
- Race conditions if multiple agents write simultaneously
- Verbose — agents spend tokens reading/writing orchestration files
- No structured tool calls — agents must parse markdown/JSON

### Best used as a complement to other approaches, not standalone.

---

## Approach 6: Anthropic Agent SDK (TypeScript)

### Concept

Use the `claude_agent_sdk` (or `@anthropic-ai/sdk` directly) to build orchestration logic in TypeScript within the main process, bypassing CLI agents entirely for coordination tasks.

### How It Works

- The main process imports the Anthropic SDK
- An **OrchestratorService** makes API calls to Claude for planning and decision-making
- For execution, it can either:
  - **A)** Continue using CLI agents (Claude Code, Cursor) via PTY for implementation work
  - **B)** Use the SDK directly for lighter tasks (code review, summarization, context synthesis)
- The orchestrator maintains conversation state in-process, avoiding the overhead of CLI startup and context loading

### Architecture

```
┌──────────────────────────────────────────────────┐
│                   Main Process                    │
│                                                   │
│  ┌─────────────────────────────────────────────┐ │
│  │          OrchestratorService                 │ │
│  │                                              │ │
│  │  ┌──────────────┐  ┌─────────────────────┐  │ │
│  │  │ Anthropic SDK │  │  Conversation State  │  │ │
│  │  │ (API calls)   │  │  (in-memory)         │  │ │
│  │  └──────┬────────┘  └─────────────────────┘  │ │
│  │         │                                     │ │
│  │    Decision layer:                            │ │
│  │    - Plan decomposition                       │ │
│  │    - Task routing                             │ │
│  │    - Review synthesis                         │ │
│  │    - Progress assessment                      │ │
│  └─────────┬───────────────┬────────────────────┘ │
│            │               │                       │
│       ┌────┴────┐    ┌────┴────┐                  │
│       │ PTY/CLI │    │ PTY/CLI │                  │
│       │ (Claude │    │ (Cursor │                  │
│       │  Code)  │    │  Comp.) │                  │
│       └─────────┘    └─────────┘                  │
└──────────────────────────────────────────────────┘
```

### Token Efficiency Gains

This is where the biggest efficiency wins live:

1. **Targeted API calls for coordination**: Instead of a CLI agent loading full project context just to decide "what should I do next?", the orchestrator makes a focused API call with only the relevant state
2. **Persistent conversation**: The orchestrator maintains its conversation in memory — no re-loading context on each interaction
3. **Tool definitions are app-native**: Instead of agents discovering tools through MCP/CLI, the orchestrator has direct TypeScript access to git, fs, settings, etc.
4. **Summary injection**: When spawning a specialist agent, the orchestrator can synthesize a minimal context summary rather than the agent re-reading everything
5. **Streaming decisions**: Use streaming API responses to update the UI in real-time as the orchestrator plans

### Hybrid Model

The most powerful pattern is **SDK for thinking, CLI for doing**:

### Pros

- **Most token-efficient** — targeted API calls with minimal context
- **Fastest coordination** — no CLI startup overhead for decisions
- **Full app integration** — orchestrator is native TypeScript with direct service access
- **Conversation continuity** — orchestrator remembers everything without re-loading
- **Model flexibility** — can use Haiku for simple routing, Opus for complex planning

### Cons

- Requires API key management in the app (user provides their key or we manage auth)
- Two paradigms: SDK calls for thinking + CLI for execution adds complexity
- SDK doesn't have Claude Code's built-in tool implementations (file edit, bash, etc.)
- Need to handle API errors, rate limits, and billing in-app

---

## Approach 7: Structured Output Parsing (Enhance What Exists)

### Concept

Before building new infrastructure, maximize what the current PTY + stream-json architecture already provides.

### What Claude Code's `--output-format stream-json` Already Gives Us

Claude Code in stream-json mode emits structured events:

```json
{"type": "system", "subtype": "init", ...}
{"type": "assistant", "message": {...}, "content": [...]}
{"type": "tool_use", "name": "Read", "input": {...}}
{"type": "tool_result", "content": "..."}
{"type": "result", "subtype": "success", "result": "...", "cost_usd": 0.12}
```

### What We Can Extract

- **Tool calls**: Every file read, write, edit, bash command, grep, glob
- **Agent reasoning**: The assistant message content between tool calls
- **Cost tracking**: Per-agent token usage and cost
- **Completion signals**: Success/failure with exit reasoning
- **Sub-agent activity**: When Claude Code spawns its own sub-agents

### Enhanced PTY Parser

```
PTY Output Stream
      │
      ▼
┌──────────────┐
│ StreamParser  │  ← per-agent, runs in main process
│              │
│ Extracts:    │
│ - tool_use   │──→ Timeline events (real-time)
│ - progress   │──→ Progress bar / status
│ - errors     │──→ Error panel / alerts
│ - result     │──→ Completion handler
│ - cost       │──→ Cost tracker
│ - files      │──→ File change predictor
└──────────────┘
```

### What This Enables Without New Infrastructure

1. **Live timeline**: Tool-use events stream into the Timeline as they happen (not just on exit)
2. **Progress estimation**: Track how many files an agent has touched vs. how many the spec mentions
3. **Cost dashboard**: Real-time token spend per agent, per task, per workstream
4. **Early intervention**: If an agent starts doing something unexpected, surface it immediately
5. **Handoff context**: When Agent A finishes, extract its key decisions/findings and inject them into Agent B's prompt automatically
6. **Failure detection**: Detect error patterns and retry or escalate before the agent gives up

### Pros

- **No new dependencies** — builds on existing PTY capture
- **Immediate value** — can ship incrementally
- **Works now** — Claude Code already emits this format
- **Foundation** — everything learned here feeds into more sophisticated approaches

### Cons

- One-directional (read-only from agent output)
- Doesn't enable agent-to-agent communication
- Parsing is fragile if output format changes
- Only works for agents that emit structured output (Claude Code yes, Cursor's `agent` CLI partially)

---

## Token Efficiency: A Cross-Cutting Concern

Regardless of which communication approach we choose, there are several strategies to reduce token usage:

### 1. Context Windowing

**Problem**: Each agent loads the full project context independently.

**Solution**: The app maintains a **context cache** — a structured summary of the project state that can be injected into agent prompts. This includes:

- File tree (with relevance scores based on the task)
- Recent git history
- Key architectural decisions
- Results from prior agents in the current workstream

Instead of each agent re-discovering the project, they start with a focused context window.

### 2. Incremental Context

**Problem**: Agent B re-reads files that Agent A just wrote.

**Solution**: When spawning Agent B after Agent A, include a **diff summary** of what A changed rather than having B discover it independently. The app already computes this via the review bridge.

### 3. Tool Result Caching

**Problem**: Multiple agents run the same tool calls (e.g., reading the same config file).

**Solution**: At the MCP/orchestrator level, cache tool results with TTL. If Agent B asks for a file that Agent A read 30 seconds ago and hasn't been modified since, return the cached result.

### 4. Model Tiering

**Problem**: Using Opus for every decision, including trivial routing.

**Solution**: The orchestrator uses different models for different tasks:

- **Haiku**: Task routing, status checks, simple parsing
- **Sonnet**: Code review, context synthesis, progress assessment
- **Opus**: Complex planning, architectural decisions, failure analysis

### 5. Prompt Compression

**Problem**: Spec files and context grow large over a workstream.

**Solution**: Between agent runs, use a fast model to compress accumulated context into a summary. Feed the summary, not the raw history, to subsequent agents.

### 6. MCP Resources Over Tool Calls

**Problem**: Agents use tool calls to discover project state, each costing input + output tokens.

**Solution**: MCP resources are fetched as context (input tokens only) and can be scoped precisely. An agent reading `project://git/status` as a resource is cheaper than the agent deciding to run `git status` via a tool call (which costs the tool-use overhead + the model reasoning about the result).

---

## Recommended Architecture: Layered Hybrid

The approaches above aren't mutually exclusive. The recommended path is a **layered architecture** that starts simple and adds capability:

### Layer 0: Enhanced Output Parsing (ship first)

- Parse `stream-json` output from Claude Code
- Populate Timeline with real-time tool-use events
- Track cost per agent
- Extract completion context for handoffs
- **Effort**: Low — build on existing PTY infrastructure
- **Value**: Immediate visibility improvements

### Layer 1: Filesystem Protocol (ship alongside Layer 0)

- `.allurbase/orchestration/` directory for task specs, status, and shared context
- App watches directory and updates UI
- Agents read/write orchestration files as part of their normal file operations
- **Effort**: Low — just conventions and a file watcher
- **Value**: Persistent, inspectable orchestration state

### Layer 2: App MCP Server (core Phase 3 deliverable)

- AllUrBase exposes an MCP server with project resources and orchestration tools
- Agents connect via `--mcp-config` or equivalent
- Tools: `spawn_agent`, `update_task`, `request_review`, `share_context`, `delegate_to`
- Resources: project state, git status, task queue, shared context
- **Effort**: Medium — MCP server implementation + agent configuration
- **Value**: Structured bidirectional communication, agent-initiated delegation

### Layer 3: SDK Orchestrator (power feature)

- `OrchestratorService` in main process using Anthropic SDK
- Makes targeted API calls for planning, routing, and review
- Maintains persistent conversation state
- Uses model tiering for cost efficiency
- Spawns CLI agents for execution, SDK for thinking
- **Effort**: Medium-High — new service + API key management + conversation state
- **Value**: Maximum token efficiency, fastest coordination, model flexibility

### Layer 4: Workflow Engine (future)

- Visual workflow builder in the UI
- Drag-and-drop task graphs with conditional branching
- Predefined workflow templates (e.g., "implement Notion board", "fix all lint errors")
- Human approval gates at configurable points
- **Effort**: High — new UI surface + execution engine
- **Value**: Non-technical users can define automated workstreams

---

## UI/UX Surfaces for Phase 3

### Timeline as First-Class Panel (Phase 3 requirement from Notion doc)

The Notion doc explicitly calls for Timeline to become a **first-class panel on the right-hand side** (like File Explorer), accessible from any view and toggleable via keyboard shortcut and menu item. This is the primary surface for monitoring multi-agent workflows — it needs to graduate from its current in-view embedding to a persistent, always-available panel.

- Real-time streaming of agent tool calls and reasoning
- Cost tracking per agent and per workstream
- Expandable detail on each event
- Filter by agent, event type, time range
- Agent lifecycle messages: started, progress, hand-off, complete, error
- Clickable events that navigate to the relevant terminal, review tab, or code file

### Orchestration View (new)

- Task dependency graph visualization
- Status of each task (pending / in-progress / review / done / failed)
- Agent assignment per task
- Estimated vs. actual cost per task
- One-click approval gates

### Agent Drawer (new)

- Live view of all active agents
- Per-agent: current tool call, tokens used, files touched, elapsed time
- Kill / pause / redirect controls
- Output stream viewer (raw + parsed)

### Workstream Builder (Layer 4)

- Visual DAG editor for defining task sequences
- Template library for common patterns
- Variable injection (e.g., "for each file matching *.vue, run lint and fix")
- Schedule triggers (on commit, on PR, on cron)

### Integrations Panel (Advanced)

- Unified UI for configured integrations (GitHub, Notion, Supabase, Jira, etc.)
- Quick-action buttons for common operations (create PR, update ticket, run query)
- Status indicators for connected services
- **Foobar2000 / Music Control** — the Notion doc envisions a fun integration: using `foo_ai` MCP and `foo_beefweb` plugin for in-app music control and agentic Foobar2000 interaction (later-phase novelty, but signals the extensibility vision)

---

## Competitive / Ecosystem Considerations

### Claude Code's Direction

- Claude Code's sub-agent architecture is maturing — lean into it rather than replacing it
- The `--output-format stream-json` flag was designed for exactly this kind of integration
- MCP support in Claude Code is first-class — building an MCP server is the blessed integration path
- The Agent SDK is available for building custom agents in TypeScript

### Cursor / Windsurf / Other Agents

- MCP is becoming the standard protocol — agents that support it can plug into our orchestration
- For agents without MCP support, the filesystem protocol is the universal fallback
- The PTY parser approach works for any CLI agent that produces parseable output

### What Makes AllUrBase Different

- **Multi-agent, multi-model**: Not locked to one AI provider or one agent
- **Human-in-the-loop by design**: Review gates, approval steps, visible reasoning
- **Workstream automation**: Not just "chat with AI" but "define a workflow and let AI execute it"
- **Cost awareness**: Token tracking and model tiering make automation economically viable

---

## Centralized MCP & Skills Management

The Notion doc calls out a key settings feature: **centralize MCP servers and skills between LLMs**. Today, each agent (Claude Code, Cursor) manages its own MCP configuration independently. This means:

- Duplicate MCP server definitions across agent configs
- Skills defined for one agent aren't available to another
- No unified view of what capabilities are available across the system

### The Unified Registry

AllUrBase should maintain a **single registry of MCP servers and skills** that gets projected into each agent's configuration at spawn time:

```
Settings → MCP Registry
  ├── notion-mcp (server config)
  ├── github-mcp (server config)
  ├── allurbase-mcp (the app's own server — auto-configured)
  └── custom-user-servers...

Settings → Skills Registry
  ├── /task-signoff (skill definition)
  ├── /commit (skill definition)
  └── custom-user-skills...
```

When spawning an agent:

1. Read the MCP registry from settings
2. Generate the agent-specific MCP config format (`.mcp.json` for Claude, equivalent for others)
3. Inject the config via CLI flags or temp file
4. Skills get injected into the agent's system prompt or CLAUDE.md

This means adding a new MCP server or skill in AllUrBase settings automatically makes it available to every agent — no manual per-agent configuration.

### Skills as Shared Workflows

Skills today are agent-specific (Claude Code slash commands). In the AllUrBase model, a skill could be:

- A prompt template that any agent can execute
- A sequence of app-native actions (git operations, file manipulations, API calls)
- A mini-workflow: "run lint → fix errors → commit → push"
- An integration shortcut: "update Notion card status to In Review"

The app becomes the skill execution engine, not the individual agents. Agents can invoke skills through the MCP server (`call_skill("task-signoff")`), and the app orchestrates the actual execution.

---

## Decisions & Open Questions

### 1. API Key Management & Cost Modeling

**Decision**: Settings screen with per-provider key fields. Simple, no OAuth complexity.

**Cost Analysis — Subscription vs. API**

Current spend: ~$60/month ($20 each for Claude Code, Cursor, Gemini subscriptions).

The shift to direct API usage changes the cost model fundamentally. Subscriptions are flat-rate with usage caps; API is pay-per-token with no caps. Here's a rough model:

**Key takeaway**: If you're currently running ~5 significant agent tasks per day on Opus, direct API could cost $150–250/month — significantly more than $60 in subscriptions. But model tiering changes this dramatically:

- **Aggressive tiering** (Sonnet for implementation, Haiku for routing, Opus only for complex planning): ~$80–100/month
- **Moderate tiering** (Opus for hard tasks, Sonnet for the rest): ~$120–160/month
- **No tiering** (Opus for everything): ~$250+/month

**Hybrid approach**: Keep the Claude Code $20/month subscription for implementation agents (they run via CLI anyway), use the API only for the orchestrator and light tasks. This gives you Opus CLI usage at flat rate + cheap SDK calls for coordination. Estimated total: **$20 (sub) + $15–30 (API) = $35–50/month** — potentially cheaper than the current $60.

**Recommendation**: Start with the hybrid approach. The SDK orchestrator (Layer 3) should default to Sonnet for most decisions, with an "escalate to Opus" option for complex planning. Build a cost dashboard early so you can see actual spend and adjust.

**Per-workstream budget caps**: Confirmed. Each workstream gets a configurable dollar cap. When spend hits the threshold, the workstream pauses and notifies the human. This lives in the orchestration plan (`plan.json`) and is enforced by the cost tracker in real-time. Default: $10, adjustable per workstream at kickoff or mid-flight.

### 2. Concurrency Model

**Decision**: Global cap of 4 simultaneous agents (default), adjustable up to 12 via a slider in settings.

This is a smart constraint — both for cognitive load and for practical reasons:

- **Resource limits**: Each PTY + agent process consumes ~100–200MB RAM. At the default of 4: ~0.5–1GB overhead on top of Electron (~300MB base). At the max of 12: ~1.5–2.5GB — still manageable on a 16GB+ machine but worth surfacing in a resource monitor. The settings slider should show estimated RAM impact.
- **API rate limits**: Anthropic's API has per-organization rate limits. 4 concurrent Opus requests is well within standard tier limits. At 12 concurrent, rate limiting becomes a real concern — the orchestrator should queue agent spawns if the API returns 429s rather than failing outright. Claude Code subscription has its own concurrency rules.
- **Git contention**: With worktrees (see #6), even 12 agents can work in parallel without file conflicts. The merge step becomes the bottleneck — the orchestrator should serialize merges to avoid conflicts cascading.

**Smart fallback design**:

```
Agent budget exhaustion flow:
1. Agent hits token/cost threshold
2. Orchestrator receives "budget_warning" signal
3. If remaining work is trivial → fall back to Sonnet/Haiku to finish
4. If remaining work is substantial → pause agent, notify human
5. Human decides: allocate more budget, downgrade model, or halt
```

The model fallback should be configurable per workstream:

- **Aggressive**: Auto-downgrade to cheapest model that can finish the task
- **Conservative**: Pause and ask human
- **Budget cap**: Hard dollar limit, halt at threshold regardless

The global cap applies across all workstreams. If two workstreams are running, they share the pool. The orchestrator handles allocation — it can prioritize a time-sensitive workstream by giving it more of the pool. The slider in settings (`orchestration.maxConcurrentAgents`) should have clear labels: 4 (conservative), 8 (moderate), 12 (maximum). Values above 8 should show a warning about increased RAM and API rate pressure.

### 3. Failure Recovery

**Decision**: Human-in-the-loop on failure. Orchestrator surfaces detail, human decides next step.

Implementation design:

```
Failure severity tiers:
┌──────────────┬───────────────────────────────────┬──────────────────────┐
│ Severity     │ Example                           │ Behavior             │
├──────────────┼───────────────────────────────────┼──────────────────────┤
│ Recoverable  │ Lint error, test failure,          │ Orchestrator retries │
│              │ transient API timeout              │ once automatically   │
├──────────────┼───────────────────────────────────┼──────────────────────┤
│ Degraded     │ Agent exceeded budget, partial     │ Pause workstream,    │
│              │ completion, unexpected file         │ notify human with    │
│              │ conflicts                          │ context + options    │
├──────────────┼───────────────────────────────────┼──────────────────────┤
│ Hard failure │ Agent crash, git corruption,       │ Halt immediately,    │
│              │ unrecoverable error                │ preserve state for   │
│              │                                    │ human diagnosis      │
└──────────────┴───────────────────────────────────┴──────────────────────┘
```

The notification should include:

- What the agent was trying to do
- What went wrong (error message, stack trace, last tool call)
- What state was left behind (uncommitted changes, partial files)
- Suggested actions: Retry / Resume from checkpoint / Abort & rollback / Reassign to different agent

**Rollback capability**: Before each agent starts a task, the app records the git SHA. On hard failure, the human can one-click rollback to that SHA. The `.allurbase/orchestration/` state persists the plan so work can resume from the last successful task.

### 4. Context Boundaries

**Recommendation**: A tiered context strategy based on the relationship between agents.

```
Context tiers:
┌─────────────────────┬──────────────────────────────────────────────┐
│ Relationship        │ Context shared                                │
├─────────────────────┼──────────────────────────────────────────────┤
│ Orchestrator →      │ FULL: project architecture (CLAUDE.md),      │
│ Specialist          │ task spec, relevant file list, prior agent    │
│                     │ results summary, git state. (~2-5K tokens)   │
├─────────────────────┼──────────────────────────────────────────────┤
│ Specialist →        │ MINIMAL: handoff summary written by the      │
│ Next Specialist     │ completing agent (~500-1K tokens), plus      │
│ (sequential)        │ the diff of what changed. No raw reasoning.  │
├─────────────────────┼──────────────────────────────────────────────┤
│ Specialist ↔        │ NONE directly. Each gets its own task spec   │
│ Parallel Specialist │ from the orchestrator. Shared context only   │
│                     │ via the filesystem protocol (.allurbase/).   │
├─────────────────────┼──────────────────────────────────────────────┤
│ Agent → Orchestrator│ STRUCTURED: completion status, files changed,│
│ (on complete)       │ cost incurred, handoff notes, error details. │
│                     │ No raw conversation history.                  │
└─────────────────────┴──────────────────────────────────────────────┘
```

**The key principle**: Never pass raw conversation history between agents. Always compress through a structured handoff format. The orchestrator is the only entity that accumulates full workstream context, and even it should periodically compress via prompt summarization (using Haiku — cheap and fast).

**Practical implementation**: When an agent completes, the app extracts a structured handoff from the stream-json output:

- Files created/modified/deleted
- Key decisions made (extracted from assistant messages)
- Warnings or caveats noted
- Suggested next steps

This structured handoff is what gets passed to the next agent — not the 50K tokens of raw conversation.

### 5. Security & Guardrails

Here are the concrete guardrails for preventing runaway automation:

**Tier 1 — Hard limits (non-overridable)**

- **Max concurrent agents**: 4–12 range, configurable via slider (from decision #2)
- **Max agent spawn depth**: 2 levels (orchestrator → specialist, specialist cannot spawn further agents). Prevents recursive agent spawning loops.
- **Max total cost per workstream**: Configurable dollar cap (default: $10). Workstream pauses at threshold.
- **Max single agent runtime**: Configurable timeout (default: 30 minutes). Agent is killed if exceeded.
- **File scope**: Agents can only modify files within the open project directory. No system file access, no `~/.ssh`, no `/etc`.

**Tier 2 — Soft limits (overridable by human)**

- **Destructive operations require approval**: `git push --force`, `rm -rf`, database drops, branch deletion. The MCP server intercepts these and prompts the human.
- **External network calls**: If an agent attempts to make HTTP requests or API calls not through the app's integrations layer, flag it. The agent should use the app's SDK-backed integrations, not raw `curl`.
- **New file creation threshold**: If an agent creates more than N files (default: 20) in a single task, pause and confirm. This catches agents that go off-script and start scaffolding entire frameworks.

**Tier 3 — Observability (no enforcement, just visibility)**

- **Token burn rate**: If an agent is consuming tokens faster than expected (e.g., 2x the estimated rate for its task), surface a warning in the Timeline.
- **Loop detection**: If stream-json output shows the same tool call repeated 3+ times with similar inputs, flag potential infinite loop.
- **Scope drift detection**: If an agent starts modifying files not mentioned in its task spec, surface it as a warning (not a block — sometimes legitimate).

**The escape hatch**: A "Kill All Agents" button in the UI that immediately terminates all PTY processes, preserves git state, and writes a crash report to `.allurbase/orchestration/`. Nuclear option, but necessary.

### 6. Git Strategy — Worktrees

**Decision direction**: Yes, git worktrees are the right approach for concurrent agents.

**How it works**:

```
project/                          ← main worktree (human + orchestrator)
  .git/
  .allurbase/
  src/
  ...

project/.git/worktrees/
  agent-task-001/                 ← Agent A's isolated workspace
  agent-task-002/                 ← Agent B's isolated workspace
```

Each agent gets:

1. A worktree created from the current branch: `git worktree add ../agent-task-001 -b task/001-auth`
2. Its PTY `cwd` set to the worktree path
3. Full isolation — no file conflicts with other agents or the human
4. On completion, the orchestrator merges the task branch back

**Merge strategy**:

```
main ─────────────────────────────────────────── main (after merge)
  │                                                ▲
  ├── task/001-auth (Agent A worktree) ───────────┤
  │                                                │
  └── task/002-ui-polish (Agent B worktree) ──────┘
```

- Sequential tasks: Fast-forward merge or rebase onto main after each completion
- Parallel tasks: Merge sequentially after both complete, with conflict resolution
  - If conflicts arise: Orchestrator attempts auto-resolution (via SDK, cheap). If it fails, surfaces to human.
- The human's main worktree stays clean — they're reviewing diffs, not resolving conflicts

**Worktree lifecycle**:

1. Orchestrator creates worktree + branch before spawning agent
2. Agent works entirely within its worktree
3. On agent completion, review bridge diffs the task branch against main
4. Human approves → app merges and removes worktree
5. On failure → worktree preserved for human inspection, cleaned up on explicit dismiss

**Caveats**:

- Worktrees share the `.git` directory, so `git stash` and some operations can collide — agents should be instructed to commit, not stash
- File watchers need to be scoped per worktree, not global
- The File Explorer always shows the main worktree. Agent worktrees are invisible to the user — they only surface through the review bridge when diffs are ready. No "peek" capability needed; this keeps the UI focused and avoids half-finished code creating confusion.

### 7. Review Granularity

**Decision**: Notify per-task and per-workstream. Per-agent only on failure or input needed.

Implementation:

```
Notification levels:
┌───────────────┬──────────────────────────────────┬────────────────────┐
│ Event         │ Notification                      │ Where              │
├───────────────┼──────────────────────────────────┼────────────────────┤
│ Agent starts  │ Timeline event only               │ Timeline panel     │
├───────────────┼──────────────────────────────────┼────────────────────┤
│ Agent         │ Timeline event only (unless it's  │ Timeline panel     │
│ completes     │ the last agent in a task)         │                    │
├───────────────┼──────────────────────────────────┼────────────────────┤
│ Task complete │ Review notification — diff ready, │ Timeline + toast + │
│               │ summary of what changed, cost     │ review badge       │
├───────────────┼──────────────────────────────────┼────────────────────┤
│ Workstream    │ Full summary — all tasks, total   │ Timeline + modal   │
│ complete      │ cost, files changed, branches     │ or dedicated view  │
│               │ ready for merge                   │                    │
├───────────────┼──────────────────────────────────┼────────────────────┤
│ Agent needs   │ Blocking notification — what the  │ Timeline + toast + │
│ human input   │ agent needs, suggested actions     │ optional sound     │
├───────────────┼──────────────────────────────────┼────────────────────┤
│ Agent fails   │ Error detail — what happened,     │ Timeline + toast + │
│               │ state preserved, rollback option  │ error badge        │
└───────────────┴──────────────────────────────────┴────────────────────┘
```

The workstream completion summary is the key review artifact — it should be a structured document (generated by the orchestrator) that includes:

- Tasks completed and their outcomes
- Total token/cost spend
- Files changed across all tasks (deduplicated)
- Branches ready for merge (if using worktrees)
- Any warnings, caveats, or deferred items
- One-click "merge all" if all tasks passed review

### 8. Chat Agent Implementation Strategy (new)

Building on the "senior architect harness" concept — how do we actually implement this?

**Option A: Claude Code in architect mode**

- Run Claude Code with a custom system prompt that emphasizes planning over implementation
- Give it MCP access to AllUrBase for spawning agents and managing tasks
- Pros: Fastest to build, leverages existing Claude Code infrastructure
- Cons: Full CLI overhead for what is often a lightweight planning conversation

**Option B: SDK-powered chat service**

- Chat agent is the Layer 3 OrchestratorService itself
- Anthropic SDK in main process, streaming responses to the Chat view via IPC
- Can switch models mid-conversation (Haiku for quick questions, Opus for complex planning)
- Pros: Most efficient, tightest app integration, model flexibility
- Cons: Must implement tool use manually (or use Agent SDK's tool framework)

**Option C: Hybrid — SDK chat with CLI delegation** (recommended)

- Chat conversation runs on SDK (cheap, fast, persistent)
- When the chat agent decides to execute, it spawns Claude Code / Cursor via PTY
- Best of both worlds: lightweight conversation + heavy-duty execution
- This is essentially the "SDK for thinking, CLI for doing" pattern from Approach 6

**Decision**: Chat is a single working session per project — not multi-conversation, but a persistent session akin to Claude Code's terminal experience. Key capabilities:

- **Model switching mid-session**: A dropdown or command to switch between Haiku/Sonnet/Opus without clearing context. Use Haiku for quick questions, escalate to Opus for complex architectural reasoning.
- **Context management**: Manual clear (`/clear`) and compact (`/compact`) commands. Compact uses Haiku to summarize the conversation into a condensed context, preserving key decisions while freeing token headroom. The app should also auto-compact when context approaches the model's window limit, with a notification: "Context compacted — N tokens freed."
- **Session persistence**: The working session state (messages, model, context) should survive app restarts. Store serialized conversation in `.allurbase/chat-session.json` or similar. This means you can close AllUrBase, reopen, and pick up where you left off.
- **Orchestration integration**: The chat session IS the orchestrator interface. When you tell the chat to "implement these 3 tasks from the Kanban," it plans via SDK, then spawns CLI agents. The chat shows the plan, progress updates, and surfaces review requests inline.

### 9. Cursor CLI Longevity Risk (new)

The `agent` CLI (Cursor Composer) is a dependency worth flagging. Cursor is a VC-backed product that could:

- Change their CLI interface without notice
- Deprecate the CLI in favor of their IDE-only experience
- Add authentication requirements that break headless usage

**Mitigation**: Design the agent registry and spawn system to be agent-agnostic from day one. The `AgentConfig` interface already supports this — but the orchestration layer should never have Cursor-specific logic baked in. If Cursor disappears, swapping in another agent (Windsurf, Aider, Copilot CLI, a custom Agent SDK agent) should be a config change, not a code change.

**Agent landscape**: Claude Code is the primary agent for the foreseeable future. Cursor is secondary and at risk of deprecation or lock-in. GPT-5.4 is on the radar but low priority — OpenAI's CLI tooling and pricing would need to be competitive to justify integration. The pragmatic path:

1. **Claude Code**: First-class, deeply integrated (stream-json parsing, sub-agents, MCP)
2. **Custom Agent SDK agents**: Second priority — building lightweight specialist agents using Anthropic's Agent SDK gives us full control without CLI dependency. These could replace Cursor for focused tasks.
3. **Generic CLI adapter**: A thin adapter that works with any CLI agent that accepts a prompt and produces output. Cursor, Aider, Copilot CLI, or future tools plug in here. No deep integration, just spawn-and-monitor.
4. **OpenAI / other providers**: Only if their CLI agent story matures and pricing is competitive. The SDK orchestrator (Layer 3) could use OpenAI's API as an alternative model provider without needing a separate CLI agent.

This means the agent registry in settings should support three tiers: **native** (Claude Code with full parsing), **SDK** (custom agents built with Agent SDK), and **generic** (any CLI tool with basic spawn/monitor).

---

## Summary

**The recommended path**: Layer 0 → 1 → 2 → 3, shipping incrementally. Each layer is independently useful and builds on the previous one. The MCP server (Layer 2) is the architectural keystone — it's where true inter-agent communication becomes possible. The SDK orchestrator (Layer 3) is where token efficiency and automation power reach their peak.