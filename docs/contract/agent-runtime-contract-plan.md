# Agent Runtime Contract Layer Plan

**Status:** Planning  
**Scope:** Claude and OpenAI/Codex model providers only  
**Created:** 2026-06-04

## Purpose

AllUrBase has started to expose richer Claude-style agent interactions: plan mode, automatic execution modes, and user-question affordances. The next step is to avoid baking those behaviors directly into a Claude-specific path.

This document proposes a provider-neutral **Agent Runtime Contract** that lets the UI render the same interaction patterns for Claude and OpenAI/Codex while keeping provider-specific protocol details isolated behind adapters.

The contract should be owned by AllUrBase. Claude and OpenAI provide useful primitives, but neither provider should define the application's internal UX, permission, pause/resume, or trace semantics.

## Goals

- Normalize Claude and OpenAI/Codex agent behavior into one internal runtime model.
- Support shared UI patterns for planning, approvals, auto mode, tool timelines, user questions, and run status.
- Keep provider-specific SDK/CLI/API quirks outside renderer components.
- Make mode restrictions enforceable by AllUrBase, not by prompt instruction alone.
- Preserve enough trace detail to debug, replay, and eventually evaluate agent runs.
- Leave room for future providers without designing around the weakest backend now.

## Non-Goals

- Implement Ollama or other local providers in this phase.
- Replace all existing Claude or Codex transport code immediately.
- Build a full workflow engine.
- Trust model-declared mode behavior as a security boundary.
- Require identical raw tool names or event formats across providers.
- Add a new permission-prompt UI for every possible shell or filesystem action in the first pass.

## Core Design

Introduce a contract layer between provider transports and the UI/state stores:

```text
Provider Transport
  Claude CLI / SDK
  OpenAI Responses API / Codex CLI

Provider Adapter
  Parses provider events
  Emits normalized runtime events
  Translates normalized user inputs back to provider commands/messages

Agent Runtime
  Owns modes, policy, approvals, pause/resume, run lifecycle, trace log

Application UI
  Chat cards, timeline, plan cards, ask-user prompts, progress states
```

The important boundary is this: providers may **request** actions, ask questions, emit plans, or describe tool usage. The AllUrBase runtime decides what those events mean, whether they are allowed, how they are rendered, and what happens next.

## Runtime Concepts

### Agent Provider

An agent provider is a backend capable of producing assistant output and, optionally, structured tool events.

Initial providers:

- `claude`
- `openai`
- `codex`

`codex` may be represented as a distinct provider when using the Codex CLI, or as an OpenAI-backed runtime profile when using the OpenAI API. The contract should allow both without forcing the UI to care.

### Agent Run

An agent run is one user-initiated execution unit.

```ts
interface AgentRun {
  id: string
  conversationId: string
  provider: AgentProviderId
  mode: AgentMode
  status: AgentRunStatus
  startedAt: number
  completedAt?: number
  parentRunId?: string
  traceId?: string
}
```

Suggested statuses:

- `queued`
- `starting`
- `streaming`
- `awaiting_user`
- `awaiting_approval`
- `paused`
- `completed`
- `failed`
- `cancelled`

### Agent Modes

Modes are app-level execution profiles. They are not just prompt text.

```ts
type AgentMode =
  | 'ask'
  | 'plan'
  | 'execute'
  | 'auto'
  | 'review'
```

Mode semantics:

| Mode | Intent | Runtime policy |
| --- | --- | --- |
| `ask` | Answer questions and inspect context | Read-only tools only |
| `plan` | Analyze and produce an implementation plan | Read-only tools, plan artifacts, ask-user allowed |
| `execute` | Make approved changes | File edits and safe commands allowed |
| `auto` | Continue bounded execution with fewer prompts | Same as execute plus autonomy budget |
| `review` | Inspect completed or proposed work | Read-only, diff/test/log tools allowed |

The runtime must enforce tool access from the mode policy. The model can be told which mode it is in, but the policy engine is the source of truth.

### Tool Policy

Every tool exposed to an agent should carry metadata:

```ts
interface RuntimeToolPolicy {
  toolName: string
  category: 'read' | 'write' | 'command' | 'network' | 'question' | 'approval' | 'provider'
  modes: AgentMode[]
  requiresApproval: boolean
  commandAllowlist?: string[]
  protectedPaths?: string[]
  timeoutMs?: number
}
```

Policy rules should be evaluated before execution. Provider-native permissions are useful defense in depth, but AllUrBase needs its own gate because provider behavior and surfaces differ.

## Normalized Event Contract

Adapters should translate provider output into normalized events. UI and persistence should consume these events instead of provider-specific payloads.

```ts
interface AgentRuntimeEventBase {
  id: string
  runId: string
  conversationId: string
  provider: AgentProviderId
  createdAt: number
  sequence: number
}
```

### Event Types

Initial event set:

```ts
type AgentRuntimeEvent =
  | AgentMessageDeltaEvent
  | AgentMessageCompletedEvent
  | AgentThinkingEvent
  | AgentToolRequestedEvent
  | AgentToolApprovedEvent
  | AgentToolRejectedEvent
  | AgentToolStartedEvent
  | AgentToolCompletedEvent
  | AgentToolFailedEvent
  | AgentQuestionRequestedEvent
  | AgentQuestionAnsweredEvent
  | AgentPlanStartedEvent
  | AgentPlanUpdatedEvent
  | AgentPlanCompletedEvent
  | AgentPlanApprovedEvent
  | AgentPlanRejectedEvent
  | AgentRunStatusChangedEvent
  | AgentCheckpointCreatedEvent
  | AgentUsageUpdatedEvent
  | AgentErrorEvent
```

Key event payloads:

```ts
interface AgentToolRequestedEvent extends AgentRuntimeEventBase {
  type: 'tool.requested'
  toolCallId: string
  toolName: string
  arguments: unknown
  approvalRequired: boolean
  policyDecision: 'allow' | 'deny' | 'approval_required'
}

interface AgentQuestionRequestedEvent extends AgentRuntimeEventBase {
  type: 'question.requested'
  questionId: string
  prompt: string
  choices?: Array<{ id: string; label: string; description?: string }>
  allowFreeform: boolean
  blocking: boolean
  rationale?: string
}

interface AgentPlanCompletedEvent extends AgentRuntimeEventBase {
  type: 'plan.completed'
  planId: string
  title?: string
  markdown: string
  status: 'pending'
}
```

## Plan Contract

Plans should be stored as first-class artifacts, not only assistant markdown.

```ts
interface AgentPlan {
  id: string
  runId: string
  conversationId: string
  provider: AgentProviderId
  title?: string
  goal: string
  markdown: string
  assumptions: string[]
  affectedAreas: string[]
  steps: Array<{
    id: string
    title: string
    description?: string
    status: 'pending' | 'in_progress' | 'completed' | 'skipped'
  }>
  validation: string[]
  risks: string[]
  status: 'pending' | 'approved' | 'rejected' | 'superseded'
  createdAt: number
  updatedAt: number
}
```

For v1, providers may emit only markdown. The runtime can store the markdown and leave structured fields empty or best-effort parsed. Over time, OpenAI structured outputs and Claude tool payloads can populate richer fields.

## Ask User Contract

Ask-user behavior should be a runtime pause/resume primitive.

```ts
interface AgentQuestion {
  id: string
  runId: string
  prompt: string
  choices?: Array<{ id: string; label: string; description?: string }>
  allowFreeform: boolean
  blocking: boolean
  status: 'pending' | 'answered' | 'cancelled'
  answer?: string
}
```

Runtime behavior:

1. Adapter emits `question.requested`.
2. Runtime marks the run `awaiting_user` if blocking.
3. UI renders inline buttons, a modal, or an input affordance.
4. User answer is stored as `question.answered`.
5. Adapter resumes the provider using the provider's expected input format.

Provider mapping:

| Provider | Mapping |
| --- | --- |
| Claude | Tool-style question events when available; otherwise post-hoc parsing of MCQ/binary prompts as compatibility fallback |
| OpenAI API | Custom function tool such as `ask_user`, with tool output used to resume the response |
| Codex CLI | Native question/approval events where available; otherwise same normalized pause/resume wrapper |

## Autonomy Budget

Auto mode must have explicit runtime limits.

```ts
interface AutonomyBudget {
  maxToolCalls: number
  maxFileWrites: number
  maxCommandRuns: number
  maxRunDurationMs: number
  requireApprovalFor: Array<'package_install' | 'migration' | 'delete' | 'network' | 'deploy' | 'secret' | 'protected_path'>
}
```

Recommended defaults:

- Small tool-call budget for first implementation.
- No deploys, package installs, migrations, or destructive deletes without approval.
- Protected paths for secrets, environment files, dependency lockfiles, and project configuration.
- Hard timeout on shell commands.

## Provider Adapter Responsibilities

### Claude Adapter

Responsibilities:

- Parse Claude stream-json output into normalized events.
- Detect plan boundaries such as `EnterPlanMode` and `ExitPlanMode`.
- Map Claude tool-use/tool-result blocks to runtime tool events.
- Convert plan approval/rejection into the expected Claude follow-up message.
- Preserve Claude session IDs for resume and replay.
- Keep Claude-specific details out of chat components.

Known caveats:

- Claude plan mode is a provider behavior, not a general runtime standard.
- Existing post-hoc MCQ/binary parsing may remain necessary as a fallback.
- Some permission behavior may depend on CLI flags and transport mode.

### OpenAI / Codex Adapter

Responsibilities:

- Map Responses API events, function calls, tool calls, and output deltas into normalized events.
- Provide app-owned tools such as `ask_user`, `submit_plan`, and optionally `update_plan`.
- Map tool outputs back into Responses API continuation calls.
- Capture OpenAI trace IDs and usage information when available.
- Support Codex CLI approval/autonomy modes when using CLI transport, but still normalize them into app modes.

Known caveats:

- OpenAI API tool execution is app-owned; the API does not enforce AllUrBase's local filesystem policy for us.
- Codex CLI and OpenAI API may expose different event shapes.
- Plan mode should be implemented as a runtime/tool contract, not assumed to exist identically across OpenAI surfaces.

## Persistence

Persist normalized runtime data instead of raw provider-only events where possible.

Minimum persistence:

- runs
- runtime events
- plans
- questions
- tool calls
- usage snapshots
- provider session/resume identifiers

Raw provider payloads can be stored as debug metadata, but application behavior should be driven by normalized records.

Suggested tables or logical stores:

- `agent_runs`
- `agent_runtime_events`
- `agent_plans`
- `agent_questions`
- `agent_tool_calls`
- `agent_provider_sessions`

This can be staged. The first implementation can map normalized events into existing chat message parts, then introduce dedicated storage once the event shape stabilizes.

## UI Implications

The UI should render runtime concepts, not provider-specific concepts.

Shared components:

- `PlanCard`
- `QuestionCard`
- `ToolTimeline`
- `ApprovalPrompt`
- `RunStatusIndicator`
- `UsageBadge`
- `CheckpointBadge`

Provider branding can remain visible, but behavior should be consistent:

- A Claude plan and an OpenAI plan both render as plans.
- A Claude question and an OpenAI `ask_user` call both render as questions.
- A denied shell command and a denied OpenAI function call both render as policy decisions.

## Implementation Phases

### Phase 1: Contract Types and Event Mapper

- Add shared TypeScript types for runs, modes, events, plans, questions, tool calls, and provider IDs.
- Build pure mappers from existing Claude/Codex chat parts into normalized runtime events.
- Do not change UI behavior yet.
- Add unit tests for event normalization.

### Phase 2: Claude Plan and Question Normalization

- Move plan mode detection behind the Claude adapter.
- Emit `plan.started`, `plan.updated`, and `plan.completed`.
- Map existing plan cards from normalized plan artifacts.
- Normalize MCQ/binary user prompts into `question.requested` where safe.

### Phase 3: OpenAI Tool and Question Adapter

- Define OpenAI function tools for `ask_user` and `submit_plan`.
- Add Responses API event mapping for output deltas, tool calls, usage, and trace IDs.
- Implement pause/resume for blocking questions.
- Render OpenAI-generated questions with the same UI as Claude questions.

### Phase 4: Runtime Policy Engine

- Add mode-based tool policy evaluation.
- Enforce read-only behavior in `ask`, `plan`, and `review`.
- Add approval-required decisions for risky operations.
- Add autonomy budgets for `auto`.
- Surface policy decisions in the timeline/chat stream.

### Phase 5: Persistence and Replay

- Persist normalized runs, events, plans, questions, and tool calls.
- Preserve provider session IDs for resume where available.
- Rehydrate chat/timeline UI from normalized events.
- Keep raw provider payloads as optional debug metadata.

### Phase 6: Trace and Debug View

- Add a run-level trace view.
- Show provider events beside normalized events for debugging.
- Capture usage and cost snapshots per run.
- Add export support for run traces.

## Open Questions

- Should `codex` be treated as a separate provider ID or as an OpenAI profile with a `transport: 'codex-cli'` field?
- Should plan approval be a generic runtime event only, or should it also create a user-visible chat message?
- How much existing chat message part storage should be reused before adding dedicated runtime event tables?
- Should app-level tools like `ask_user` and `submit_plan` be exposed to all providers immediately, or only OpenAI first?
- Which filesystem paths should be protected by default in auto mode?
- How should background timeline runs and interactive chat runs share the same runtime event store?

## Risks and Caveats

- Provider parity will be imperfect. The contract should normalize UX, not pretend that Claude and OpenAI have identical semantics.
- Plan mode must be enforced by runtime policy. Prompting a model to plan without editing is not enough.
- Approval UX can become noisy if every tool call asks for confirmation. Policy defaults need to distinguish routine safe reads from meaningful side effects.
- Post-hoc parsing is useful for compatibility but should not be the long-term foundation for structured interactions.
- Raw provider event formats will continue to change. Adapters should be small, well-tested, and isolated.
- A too-large contract will slow implementation. Start with plan, question, tool, run-status, and usage events before adding workflow concepts.

## Recommended First Slice

The first shippable slice should be narrow:

1. Add shared contract types.
2. Normalize Claude plan mode into a provider-neutral `AgentPlan`.
3. Render the existing plan card from that normalized plan artifact.
4. Add an OpenAI `submit_plan` / `ask_user` tool schema behind a feature flag.
5. Add a runtime mode policy that makes `plan` read-only for both providers.

This gives AllUrBase the main architectural win without forcing a wholesale rewrite of chat, timeline, persistence, or every provider transport at once.
