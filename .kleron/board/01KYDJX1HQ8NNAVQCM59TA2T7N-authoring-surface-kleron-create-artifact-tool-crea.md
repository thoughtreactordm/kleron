---
taskId: 01KYDJX1HQ8NNAVQCM59TA2T7N
title: 'Authoring surface: kleron_create_artifact tool + create_artifact marker verb'
status: in-review
priority: high
labels:
  - artifacts
  - main
  - shared
  - mcp
  - marker-grammar
workstream: WS14
workstreamId: WS14-2
dependsOn:
  - 01KYDJWJMS48CMTM93H8CB4Q6X
effort: high
order: 3
created: '2026-07-25T21:29:05.334Z'
updated: '2026-07-25T22:44:37.418Z'
---
One tool definition reaching all three delivery channels. Spec: [[spec-artifacts]] §3, §5.

The draft spec treated marker-based emission ("Route B") as a deferred hypothetical. It isn't — `src/shared/adapters/markerGrammar.ts` + `src/main/adapters/markerFallbackParser.ts` are shipped, fence-aware and brace-matching. **Routes A and B collapse into this one card.**

### Transport decision
Agent writes the document with its **existing** `write_file`, then calls `kleron_create_artifact({ id?, type, title, path })`. The store ingests it and returns `{ id, version }`. Inline `content` was rejected: a full HTML doc JSON-escaped inside a `⟦KLERON:…⟧` marker is exactly where small local models fall apart.

### Scope
- Define `kleron_create_artifact` in `src/main/adapters/http-agentic/tools/kleronTools.ts`; add to `KLERON_TOOLS[]` and to `curatedKleronToolNames.ts` so http-agentic brands get it.
- `KLERON_OPEN_ARTIFACT_CHANNEL = 'kleron:open-artifact'`; handler ingests via `ArtifactStoreService` then `broadcast(channel, { id, type, title, version })`. Mirror the `kleron_open_doc` / `kleron_open_card` handlers at `kleronTools.ts:1098` / `:867`.
- Add `'create_artifact'` to `MarkerVerb`, `MarkerPayloadMap` and `KLERON_MARKER_GRAMMAR.verbs` in `src/shared/adapters/markerGrammar.ts`. Payload mirrors the tool schema — those schemas are the documented single source of truth, keep them in lockstep.
- Wire the verb through the dispatcher so a marker directive hits the same handler as the tool call.

### Brand reach (state it, don't overclaim)
Day-one: `claude` / `codex` / `cursor` (MCP injection) + `ollama` (native tools or markers). `openrouter` / `kimi` inherit this for free once WS2 lands — **OpenRouter is currently a stub**, `providers/resolve.ts:20-24` throws `not configured yet (pending the secrets card)`. `pi` has neither channel and gets nothing; it must degrade gracefully, not error.

### Verify
- Marker parse round-trip test (including a directive split across stream chunks and one inside a fenced block, which must be ignored).
- Tool schema test; dispatcher routes both channels to one handler.
- End to end: Claude Code and a tool-less Ollama model both produce an artifact.
- `npm run lint && npm run typecheck`.

### Lifecycle
Serialize against WS14-10 — both touch tool catalogs. Push → in-review.
