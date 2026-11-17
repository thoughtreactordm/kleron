---
title: 'Direction: Positioning, Voice and Design'
created: '2026-11-17T17:31:01.277Z'
updated: '2026-11-17T17:31:01.277Z'
---
# Direction: Positioning, Voice and Design

Status: draft 2026-11-17. This doc distills a strategy discussion into one direction for the site (`kleron-site`), the in-app copy and product design. Related specs: [[spec-security-hardening]] (backs the local-first claims) and [[spec-widget-sdk-inspectors]] (the inspector foundation).

## 1. What the evidence says

We looked for prior work before designing a benchmark. The findings shaped everything below.

- **Harnesses move cost more than quality.** The same model can swing widely across harnesses on Terminal-Bench. But a controlled 21-pair study (Arena) found the harness effect on success stays within about ±2–5%, while cost differs a lot.
- **Context files help only when humans write them.** Gloaguen et al. (ICLR 2026): context files gave no success gain and cost about 20% more. Developer-written files helped by up to about 4%, and LLM-generated ones hurt. A smaller Codex study (Lulla et al.) found AGENTS.md cut runtime and tokens.
- **Spec-driven tools are mostly untested.** The closest benchmark is Uvik's comparison of Spec Kit, Kiro, BMAD and OpenSpec against a no-spec control. A 2026 taxonomy paper says these frameworks still need independent evaluation, and that Spec Kit's weak point is relying on the agent to interpret its files.
- **Orchestrators are untested.** No controlled study of Conductor, Vibe Kanban or similar tools turned up.
- **Anthropic's own long-running-agent guidance is "markdown and discipline":** a progress file, a JSON feature list and git commits.
- **AI speed is often an illusion.** METR's 2025 RCT found experienced developers about 19% slower with AI tools while believing they were about 20% faster.

**What this means for us:** a terminal plus well-kept markdown files gets most of the code-quality benefit. Kleron should not claim to make better apps. Its real differences are:

- standards enforced by tools rather than conventions
- one workflow across every agent brand
- context with human-written quality, which the spec interview produces
- cost control through delegates
- keeping the human oriented across projects

## 2. Positioning

### 2.1 Category: "development engine"

- The site hero currently says **"Agentic IDE"**. Replace it with **development engine**.
- **Why "engine":** Kleron imposes workflow rules (spec, cards, the card lifecycle, approval gates) and supplies the plumbing that enforces them: MCP tools, routing, the project model. That is engine-like.
- **Why not "agentic":** the word is saturated, Warp claims "Agentic Development Environment", and it puts the agent ahead of the human.
- **Rejected:**
  - "Workstation" sounds dated.
  - "Studio" is the fallback, but "AI studio" is crowded (Google AI Studio, LM Studio).
  - "Command center" stays internal wording; it leans toward controlling agents rather than shaping the project.
- **Inside the product, "engine" also names a layer:** the typed project model that inspectors and agents share ([[spec-widget-sdk-inspectors]] §4.1). Call it the **project engine**.
- **Before publishing:** search for existing products using "development engine" as a category.

### 2.2 Core promise

> **You stay the engineer.** Your agents work on the same project you can see and shape.

The current hero line, *"Let agents do the work. Stay in the loop."*, is close and can stay during the transition. Candidates that put the human first:

- *A development engine for you and your agents.*
- *Your agents do the work. You stay the engineer.*
- *See and shape everything your agents touch.*

### 2.3 Audience

Solo developers juggling several projects and paying for more than one agent (Claude, Codex, Cursor, Kiro, Antigravity, local models). Collaboration stays at the edges (AGENTS.md golden rule 3).

### 2.4 Pillars

| Pillar | Claim | Proof in product |
|---|---|---|
| **Every agent, one place** | The same wiki, kanban, tools, questions and approvals work on every brand. | Kleron MCP tools; `ask_user` works on brands that lack native questions; delegates and routing profiles |
| **Standards enforced by tools, not hope** | Specs, cards and lifecycle are actions the agent takes, not text it must remember. | Spec interview, card tools, `task_*` status tools, permission cards, shell gate |
| **See and shape what agents touch** | Agent work is visible and directly editable. | Diff cards, Preview with element picking, Hub and Spaces, inspectors (planned) |
| **Local-first by architecture** | No account, no telemetry, no extension marketplace, sandboxed widgets. | Validated in [[spec-security-hardening]] §2. Make the claim only after its "claim gate" items land. |

### 2.5 What we don't claim

- "Makes better apps", "10x", "force multiplier", "ship while you sleep".
- "More secure than Cursor or VS Code". Describe our architecture; never cite a competitor's breach.
- Benchmark wins. If we publish numbers, publish the method and raw transcripts too (§5).

## 3. Voice and language

The site's current voice is right: calm, plain, short declarative sentences, no hype. Keep it.

| Use | Avoid |
|---|---|
| you stay the engineer, make the call, review, see, shape | autonomous, unleash, supercharge, 10x, force multiplier |
| development engine, project engine | agentic IDE, ADE, AI-powered |
| agents (by brand name when it matters) | AI teammates, digital workers |
| local, on your machine, in your repo | cloud-native, sync, platform |
| Familiar: delegation with oversight | always-on autonomous agent |

- Familiar is never "she" or "he". Use the name or "it".
- Prefer a 60-second demo over an adjective.

## 4. Product design direction

### 4.1 Engagement through legibility, not nudges

People stay engaged when they can see and touch the project, not when they're reminded to. Unity and Godot keep designers in the loop by making the scene inspectable.

- **Priority:** investment goes to inspectors, selection-as-context and runtime views.
- **Nudges stay as seasoning:** the spec interview, approvals, Wellbeing and Timers stay; they don't lead.

### 4.2 The workstation model

Three generic layers make up the model; a domain is a combination of them:

1. **Model adapters** read typed project data from declarative sources: JSON Schema, a SQLite schema, front-matter collections, data files.
2. **Inspectors** are a small fixed set of views (table, form, tree, then graph, timeline, media), each paired with the same agent tools.
3. **Runtime bridges** connect to what's running: CDP for Preview (exists), process output for Terminal (exists), and later database and HTTP logs.

Humans edit through inspectors and agents edit through tools, both on the same model. That shared model is the moat.

**Selection is context:** picking an element in Preview, a row in an inspector, or a card in Kanban makes it chat context. Today that's context cards, drag-to-chat and the Preview picker with source binding.

### 4.3 Domains

- **Web first.** Validate the model on two very different domains before generalizing: a web app (strong runtime, schema in code) and writing/worldbuilding (no runtime, schema in front-matter).
- **Good later fits:** backend/API, data and ML, infrastructure (behind approval gates), design systems.
- **Where Kleron is the companion, not the editor:** binary or proprietary formats (Unity binary scenes, CAD, DAWs) and state that lives in SaaS.

### 4.4 Familiar

Familiar is described as **delegation with oversight**: outward actions are gated, there's an inbox, and grants are explicit. This keeps it consistent with "you stay the engineer".

### 4.5 Feature checklist

Ask these of every new feature:

1. Does it make agent work more visible or more directly editable?
2. Does it work the same for every agent brand?
3. Does the human stay the decision-maker for outward actions?
4. Does it stay local-first, with no account and nothing listening off-machine?
5. Does it reuse an existing pattern (golden rule 1) and Nuxt UI (golden rule 2)?

## 5. Proof plan

A large cross-harness benchmark would most likely show Kleron roughly equal to a disciplined terminal-plus-markdown setup on code output. Prove what's different, at a small scale.

1. **Dogfooding story.** Kleron is built in Kleron, and its wiki and kanban history is in git.
2. **Three demo videos, 60–90 seconds each:**
   - interview, then spec, then cards, then a reviewed diff
   - Hub and Space switching without losing your place
   - one workflow on Claude, then Codex, then a local model
3. **A candor post:** "I tried to benchmark my own tool; here's what the honest claim turned out to be."
4. **Optional small study:**
   - **Setups:** three models, each as "CLI plus markdown conventions" versus "Kleron full".
   - **Runs:** three per setup.
   - **App:** an expense splitter with a hidden answer sheet for requirements.
   - **Measures:** variance across runs and models, cost per requirement met, accuracy of the agent's completion claims, and a second session in a fresh context that must respect first-session decisions.
   - **Grading:** blind, with judges from more than one vendor.
   - **Process:** write the plan down first and publish the transcripts.

## 6. Site changes (`kleron-site`)

- **Hero:** change "Agentic IDE" to "development engine". Keep or upgrade the line per §2.2.
- **Docs:** `01.what-is-kleron.md` says "human-centric agentic IDE"; align it with §2.1.
- **Privacy page:** it's a placeholder. Add a local-first statement (no account, no telemetry, what Kleron connects to and why) once [[spec-security-hardening]]'s claim gate is met.
- **Add a "How it's different" section** built from the §2.4 pillars, each with a short clip.
- **No competitor comparisons.**
- **Before launching anywhere (Show HN, r/ClaudeAI, r/LocalLLaMA),** first-run install must be painless. That's the biggest adoption risk.

## 7. Risks

- **Vendors absorb single-brand features:** kanban, planning and multi-agent features in Claude Code, Codex and Cursor. Durable advantages are working across brands, the shared project model, and the human-first philosophy.
- **Maintenance load:** tracking five or more agent CLIs is ongoing work. Keep the supported set small and solid.

## 8. Open questions

- Final hero wording and whether "development engine" survives the search for existing uses.
- Whether to run the optional study (§5.4) before or after 1.0.

## Sources

- Gloaguen et al., *Evaluating AGENTS.md* (arXiv 2602.11988): https://arxiv.org/html/2602.11988v1
- Lulla et al., *On the Impact of AGENTS.md Files* (arXiv 2601.20404): https://arxiv.org/html/2601.20404
- Arena, *Coding agents harness tax*: https://arena.ai/blog/coding-agents-harness-tax/
- Harness performance on Terminal-Bench: https://codex.danielvaughan.com/2026/04/09/harness-performance-terminal-bench/
- Uvik, *Spec-Driven Development Benchmark 2026*: https://uvik.net/blog/spec-driven-development-benchmark/
- *From Prompt to Process* (arXiv 2606.04967): https://arxiv.org/pdf/2606.04967
- Anthropic, *Effective harnesses for long-running agents*: https://anthropic.com/engineering/effective-harnesses-for-long-running-agents
- METR, 2025 RCT on experienced open-source developers (AI made them ~19% slower)
