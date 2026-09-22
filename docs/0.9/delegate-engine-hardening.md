# Delegate Engine Hardening — Spec

**Status:** proposed (no work started)
**Surface:** `src/main/services/delegate/` — `DelegateJobService.ts`, `runners.ts`, `index.ts`, `toolCatalog.ts`
**Origin:** field research into how other delegate/sub-agent engines are built, audited against ours (2026-09-22)

---

## Problem

The delegate engine works and is deliberately small. This spec records where it sits
against the rest of the field, so the gaps are a **choice** rather than an oversight — and
so the parts we already get right don't get refactored away by someone who assumes bigger
is better.

Measured state at time of writing:

| Property                | Value                                                     | Where                          |
| ----------------------- | --------------------------------------------------------- | ------------------------------ |
| Concurrency cap         | 4 per conversation                                        | `DelegateJobService.ts`        |
| Completed-job retention | 20 per conversation                                       | `DelegateJobService.ts`        |
| Job wall-clock          | 120s default, 600s cap                                    | `DELEGATE_DEFAULTS`            |
| Tool-loop guard         | `maxIterations: 10`                                       | `DELEGATE_DEFAULTS`            |
| Context preload cap     | 200 KB                                                    | `DELEGATE_DEFAULTS`            |
| Persistence             | none — live-only, in-memory                               | `DelegateJobService.ts` header |
| **Retries**             | **zero** (`grep -c retry` = 0 across every delegate file) | —                              |
| Nesting                 | one level; delegates never receive `kleron_delegate`      | `toolCatalog.ts`               |
| Activity streaming      | `SubagentStep` → `agent:task-updated` (KRA runner only)   | `runners.ts`                   |

## What we already get right — do not regress these

1. **One level of nesting.** `buildDelegateTools` hands out `CORE_TOOLS` + wiki tools and
   never `kleron_delegate`, so a delegate cannot spawn delegates. Cursor enforces the
   identical rule ("nested subagents cannot spawn further ones"). Arrived at independently;
   keep it.
2. **Bounded everything.** Iteration guard, wall-clock caps, FIFO queue, retention eviction.
   Anthropic's research system runs ~15× the tokens of a chat turn; ours structurally
   cannot run away like that.
3. **Context isolation by construction.** Each delegate gets a fresh message array — no
   parent history leaks in. This is the defining property of a subagent everywhere in the
   field, and we get it for free rather than by discipline.
4. **Cost inversion.** Most multi-agent systems cost 3–10× the tokens of a single agent.
   Ours exists to push cheap work _down_ to a local/cheap model, which inverts that
   calculus. This is the engine's whole reason to exist — features that erode it are
   probably wrong.

## Proposed work

Ordered by value-to-effort. Items 1–2 are the pair worth doing first.

### 1. Retry with backoff on transient runner failures — HIGH value, LOW effort

**Gap.** There is no retry anywhere in the delegate path. A transient provider failure (an
Ollama `503`, a dropped socket) fails the whole job, surfacing to the orchestrator as a
hard `{ success: false }`. Every comparable engine retries at least transient transport
errors.

**Shape.** Retry inside `runKraDelegate` around the provider call only — not around the
whole tool loop, which is not idempotent (a delegate that already wrote a file must not
replay it). Bounded attempts with exponential backoff, abort-aware, and the wall-clock
timeout stays the outer bound so retries cannot extend a job past its deadline.

**Care.** `AntigravityCascadeProtocol` already does exactly this shape for poll failures
(3 retries, exponential backoff capped at 2s, abort-aware). Reuse that reasoning rather
than inventing a second policy.

**Verification.** Unit test: transient failure then success completes the job; exhausted
retries still produce a clean `{ success: false }`; retries respect an abort; retries never
push past the wall-clock cap.

### 2. A real output contract — HIGH value, LOW effort

**Gap.** `delegateSystemPrompt` asks in prose for "a single concise, self-contained answer".
That is a request, not a contract. The field's finding is blunt: _if the handoff format
drifts between invocations, the parent spends tokens re-parsing instead of acting._

**Shape.** Specify the response shape the orchestrator can rely on, and say what happens
when the delegate cannot comply. Keep it prose-with-structure rather than forcing JSON —
local models comply poorly with strict JSON and we'd rather degrade than fail. The
orchestrator-facing tool description should state the same contract so both ends agree.

**Care.** The existing "write the file and report what you did rather than pasting the
whole file back" line is already a contract clause that works. Extend that style.

**Verification.** Unit test the prompt text contains the contract; manual pass that a small
local model actually honours it (this one genuinely needs a live model — assert nothing
about compliance from fixtures alone).

### 3. Prompt-caching discipline for metered providers — MEDIUM value, MEDIUM effort, NOT YET URGENT

**Gap.** Today's only wired HTTP brand is Ollama, which is local and unmetered, so caching
is worth nothing. When the OpenRouter/Kimi adapters land this becomes real money.

**Finding.** "Don't Break the Cache" (arXiv 2601.06007) shows tool results invalidate cached
prefixes, and _repeated invalidation can exceed non-cached baseline costs_. The mitigation
is structural: keep stable instructions in a cacheable prefix, keep volatile task data out
of it, and batch context mutations.

**Concrete anti-pattern to avoid.** Claude Code itself ships subagents with
`enablePromptCaching: false` hardcoded ([anthropics/claude-code#29966]), making every
subagent call miss cache on system prompt, tools and history. A known, unnecessary leak —
worth not reproducing when we wire a metered provider.

**Shape.** `runKraDelegate` builds `[system, preload + prompt]` and the loop appends tool
results. The system prompt is already stable and first — good. The work is to keep it that
way deliberately (preload is the volatile part and currently rides _inside_ the user
message) and to opt into provider caching where supported.

**Gate.** Do not start until a metered HTTP provider is wired. Record the reasoning now so
it isn't rediscovered.

### 4. Verification pass for high-stakes delegate output — MEDIUM value, MEDIUM effort

**Gap.** A delegate's result goes back to the orchestrator unexamined.

**Finding.** Anthropic names the _"early victory problem"_: agents mark work as passing
without genuinely testing it. Their mitigation is a separate verification pass for
high-stakes output, with explicit criteria — _"run the full test suite and report all
failures"_, never _"make sure it works"_.

**Shape.** Opt-in per call, not default — a verification pass doubles cost and most
delegate work (summarize, extract, read) is not high-stakes. Most naturally a flag on
`kleron_delegate` that the orchestrator sets for write-bearing tasks.

**Care.** This is the first item that meaningfully erodes the cost inversion in "what we
get right" (4). Needs evidence of delegates actually returning false-positive results
before it earns its complexity.

### 5. Crash recovery — LOW value today, HIGH effort

**Gap.** `DelegateJobService` is explicitly live-only. If the main process dies mid-job,
the job is gone: **no failure detection, no watchdog, no heartbeat**, no orphan cleanup,
and an awaiting orchestrator blocks until its own timeout.

**Finding.** Diagrid's distinction is the useful frame: _checkpointing_ says "I saved your
state, you take it from here"; _durable execution_ says "your workflow will run to
completion." Frameworks with checkpointing at least resume from step _n-1_. We restart
from nothing. But they also note checkpointing alone leaves failure detection, recovery,
and distributed coordination to you — so half-measures buy less than they look like they do.

**Why it's low value here.** Delegate jobs are capped at 120s (600s absolute). A main-
process crash kills the whole app, so there is no surviving orchestrator to resume _into_.
The realistic failure is "user restarts Kleron", after which the conversation itself is
re-hydrated from SQLite and the stale job is simply irrelevant.

**If it is ever taken:** the minimum useful version is not persistence — it's marking
in-flight jobs as `abandoned` on startup so a hydrated conversation doesn't show a delegate
frozen at "running" forever. That mirrors what
`backgroundTasks.hydrateConversation` already does for subagent runs.

### 6. Briefing quality — LOW value, LOW effort, uncertain payoff

**Gap.** Nothing evaluates whether a delegate was briefed well enough to succeed. A subagent
starting cold _"wastes its first several turns rediscovering context"_.

**Shape.** The cheapest honest version is guidance, not enforcement: extend
`delegatorGuidance.ts` to steer the orchestrator toward self-contained task descriptions
and explicit success criteria. Detecting a bad brief programmatically is not realistic.

## Anti-pattern to avoid as the Delegator evolves

Anthropic names **sequential problem-type decomposition** (plan → implement → test) as a
_"telephone game"_ that loses fidelity at each handoff, and recommends **context-centric
decomposition** — grouping work by shared context requirements rather than by task type.

This matters because the obvious way to write delegator steering prompts is exactly the
wrong one. Worth re-reading before editing `delegatorGuidance.ts`.

## Explicitly not doing

- **Multi-level nesting.** See "what we get right" (1).
- **A delegate-side orchestrator.** Delegates are bounded workers; promoting them to
  orchestrators reintroduces every cost the engine exists to avoid.
- **A second activity pipeline.** Delegate activity rides `SubagentStep` /
  `agent:task-updated`, the same rail as Claude-native and Antigravity children. The
  approach parked on `wip/delegate-transcript-clickthrough` (a private ring buffer behind a
  poll accessor) predates that rail and should not be revived.

## Sources

- [Anthropic — when to use multi-agent systems](https://claude.com/blog/building-multi-agent-systems-when-and-how-to-use-them)
- [Diagrid — checkpoints are not durable execution](https://www.diagrid.io/blog/checkpoints-are-not-durable-execution-why-langgraph-crewai-google-adk-and-others-fall-short-for-production-agent-workflows)
- [Don't Break the Cache: prompt caching for long-horizon agentic tasks (arXiv 2601.06007)](https://arxiv.org/pdf/2601.06007)
- [Cursor — subagents](https://cursor.com/docs/subagents)
- [anthropics/claude-code#29966 — subagent prompt caching disabled](https://github.com/anthropics/claude-code/issues/29966)
- [Google — architecting efficient context-aware multi-agent frameworks](https://developers.googleblog.com/architecting-efficient-context-aware-multi-agent-framework-for-production/)
- [How Anthropic built a multi-agent research system](https://blog.bytebytego.com/p/how-anthropic-built-a-multi-agent)
