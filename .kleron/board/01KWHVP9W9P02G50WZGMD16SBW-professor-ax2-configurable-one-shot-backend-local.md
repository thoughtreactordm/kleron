---
taskId: 01KWHVP9W9P02G50WZGMD16SBW
title: Professor AX2 — configurable one-shot backend (local | cli)
status: in-review
priority: medium
labels:
  - professor
  - auto-extraction
  - llm
  - backend
workstream: WS5
workstreamId: WS5-7
dependsOn:
  - 01KWHVNXS2GZX4D1GM7JMTNXJ2
effort: high
order: 6
created: '2026-07-02T16:48:15.752Z'
updated: '2026-07-02T17:41:13.171Z'
---
**Spec:** `docs/specs/professor-auto-extraction.md` §Phase 2 · Depends on AX1 (extraction core).

**Goal:** Make the one-shot extraction call's engine **configurable** — a setting selects a **sub-CLI one-shot** (reuses existing CLI auth; no API key/secret storage) **or** a **local model** (Ollama via native `/api/chat`). Reuse existing transport; do NOT bolt on the raw Anthropic SDK.

### Scope
- Abstract AX1's internal LLM seam behind a small **backend selector**: `local` (Ollama `/api/chat` — never `/v1`, per the `num_ctx` truncation constraint, see `OllamaService.ts`) vs `cli` (one-shot brand invocation via existing CLI transport, e.g. `ClaudeStreamSession.ts` et al.).
- **CLI one-shot flags are brand-specific** — verify each brand's actual non-interactive flags; do NOT copy flags across CLIs.
- Reuse existing **model-selection UI/patterns** for the model picker: `SettingsAI.vue` model-list fetch + the `ollama.models.*` feature-override pattern.
- The setting keys themselves are added/finalized in **AX4** (`professor.extraction.backend` + model selection); AX2 wires the selector to read them.

### Verify
- Toggle backend=local with an Ollama model → extraction runs via `/api/chat`; toggle backend=cli → runs a one-shot CLI invocation; both produce identical pending-lesson output shape.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on AX1. Push → in-review. Context: [[professor-auto-extraction]] spec.
