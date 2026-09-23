---
title: Jev / Decision-Model Integration
created: '2026-09-23T00:00:00.000Z'
updated: '2026-09-23T00:00:00.000Z'
---
# Jev / Decision-Model Integration

> **Status:** early design notes (2026-09-23). Not yet scoped into cards. Captured from an interactive design session so we can resume later. Context: [[delegator-design]], runtime foundation: [[kra-runtime-design]].

**Concept:** integrate *structured-decision* models (TypeSafe's **Jev**, OpenRouter `typesafe/jev-1.13`, and future "System One" peers) as a first-class primitive. These are **not chat models** — they take text + a defined option space and return a **typed choice**, not a token stream. The first and highest-leverage use is an **internal router for the delegator**.

---

## Why this is a separate primitive (not a chat agent)

Jev's architecture on OpenRouter:

```
"modality":          "text->decisions",
"input_modalities":  ["text"],
"output_modalities": ["decisions"],
"supported_parameters": []          // no streaming, no tools param
```

It is invisible in the model picker today for two independent reasons, either sufficient:

1. **OpenRouter's own list endpoint excludes it.** `typesafe/jev-1.13` is not in `GET /api/v1/models` (the 453-model list Kleron fetches) — only reachable via the dedicated `/models/typesafe/jev-1.13/endpoints` route. Kleron only reads the list endpoint, so it never sees the row.
2. **Kleron's parser drops it anyway.** `parseOpenRouterModelRow` (`src/main/adapters/http-agentic/providers/openrouter.ts:149`) discards any row whose `output_modalities` is present and lacks `"text"`. `["decisions"]` → dropped. This guard is deliberate — the whole `http-agentic` chat path assumes a text-completion stream.

**Do NOT** try to force Jev into the chat agent selector or the streaming pipeline. Its shape (defined option space in, typed choice out, non-streaming) is different enough that it deserves its own thin seam.

---

## The two candidate roles

### Role A — Invisible infrastructure (lead here)
Jev as a typed router/gate that existing flows call internally. Fast + nearly free (~$0.042/M prompt, completion free). No new UI. Candidate decisions: delegate routing (see below), kanban card triage/classification, permission auto-approvability, "is this task actually done", layout-preset selection.

### Role B — User-facing "decision" primitive (later, only if needed)
A deliberate "ask for a typed decision" gesture. **Not** an agent-picker entry. Reuse existing card infra:
- `ChatPermissionPrompt.vue` is literally a typed-decision surface (bounded options) — the house-style analog for a verdict card.
- `ChatPlanCard` / `ChatDiffCard` / `ChatArtifactCard` establish the inline structured-card pattern → a `ChatDecisionCard` slots in.
- New work needed = the **request builder** (question + option space): either a composer "Decision" mode resolving to `{ prompt, options[] }`, or an inline card the user fills in then flips to the verdict.

**Framing insight:** the renderer is the *easy* half. The hard/novel half is the **input contract** — a decision request is `prompt + a defined choice space`, which the free-text composer doesn't express. Response handling is *simpler* than chat (one-shot fetch → parse), not harder.

---

## Primary feature: Jev as the delegator's router

**Goal:** an Opus orchestrator delegates *without* naming a target; a cheap Jev call picks the best-suited delegate, so Opus doesn't burn tokens/latency enumerating the roster on every call.

### Current state (baseline)
- `kleron_delegate` addresses a delegate as `<brand>:<model>` (e.g. `ollama:qwen3:8b`, `claude:haiku`).
- `pickDelegateId(explicit, configured)` (`src/main/services/delegate/delegateId.ts:75`) = explicit per-call id wins, else static configured default, else null. **No routing intelligence** — either Opus reasons it out inline, or a hardcoded fallback.

### Proposed seam
`resolveDelegateModel` (electron-bound wrapper feeding `pickDelegateId`). Add an `auto` path:
- Caller passes **no explicit id** (or an `auto` sentinel) **and** a "smart route" setting is on → call the Jev router with `(task, roster)` → get an id.
- Otherwise → today's behavior, untouched.
- Reuse `parseDelegateId` to validate whatever the router yields.

### Refinement: classify the task, don't name the model
Do **not** have Jev pick a specific `<brand>:<model>` string (large, unstable option space — roster shifts as Ollama models come/go and keys flip). Instead:
1. **Jev classifies the task into a small, stable enum**, e.g. `read-digest | codegen | vision | long-context | cheap-bulk | needs-reasoning`. Tiny fixed option set — ideal for a System One model, easy to unit-test.
2. **A deterministic table maps class → delegate id**, assembled from capability data we already have (`delegateId` brands, OpenRouter catalog `tools`/`vision` flags, installed Ollama models). Routing *policy* stays in config, inspectable/overridable — not inside the model.

### Division of labor
- **Opus** decides *what* to delegate and shapes the task (the reasoner).
- **Jev** absorbs the high-frequency, low-nuance *routing micro-decision*.
- **Honest caveat:** for genuinely subtle "which agent" calls, Opus beats a tiny decision model. Jev-routing earns its place on **mechanical, repeated** routing only. Always keep the explicit-id override.

### Guardrails (non-negotiable)
- **Validate output** against the offered enum; anything off-list → fall back to configured default.
- **Best-effort, degrades gracefully.** Router call errors/timeouts → silently fall back to today's static pick. Never a hard dependency of the delegate hot path.
- **Skip routing** when there's one obvious target — don't pay a round-trip.

---

## Foundational slice: the decision helper

Because Jev bypasses the `http-agentic` stream adapter entirely, the first buildable unit is a small **non-streaming decision-call helper**:
- One-shot `fetch` to the OpenRouter chat-completions path for `typesafe/jev-1.13` with `(prompt, option enum)`.
- Parse + validate the typed result against the offered options.
- Return a typed `{ choice, ... }` result; no stream, no `TurnEmitter`.

**The delegate router is its first consumer** — a tidy, self-justifying first slice: one thin helper, one real use, no new UI. Role B can reuse the same helper later.

---

## Open questions (to resolve before carding)
- **Q1 — Provider access shape.** Own tiny helper vs. a narrow extension of `OpenAiCompatProvider`? Jev has empty `supported_parameters` and non-text output — likely too different for the shared provider; lean toward a dedicated helper. Confirm.
- **Q2 — How is the option space passed to Jev?** Confirm TypeSafe/Jev's actual request contract for supplying the enum/schema (prompt-embedded options vs. a structured field). Needs a probe against `/models/typesafe/jev-1.13/endpoints`.
- **Q3 — Classification enum.** Finalize the task-class list and the class→delegate map. Where does the map live (settings schema? a new config module)?
- **Q4 — Settings gating.** New key(s) under `agents.delegator.*` (e.g. `agents.delegator.smartRoute`, off by default) + the Jev model id / API key reuse (shares the OpenRouter key). Wire into `src/shared/settings/schema.ts` + the settings tab.
- **Q5 — Roster assembly.** Where does the live "candidate delegates + capability descriptors" list get built for the router prompt?
- **Q6 — Cost/latency budget.** Acceptable added round-trip per delegated task; when to short-circuit.
- **Q7 — Observability.** Surface the routing decision (chosen class + delegate) somewhere for debugging — delegate job metadata? activity stream?
- **Q8 — Role B demand.** Defer until a concrete user-facing decision use appears; revisit `ChatDecisionCard` then.

## Related
- [[delegator-design]] — the delegate engine this routes into (ids, runners, job tools, gating).
- [[kra-runtime-design]] — HTTP-provider core + capability probe the OpenRouter catalog feeds.
